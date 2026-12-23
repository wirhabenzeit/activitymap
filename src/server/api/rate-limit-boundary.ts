import { errorEnvelope } from '~/contracts/v1/error';
import {
  type RateLimitRule,
  evaluateRateLimit,
  ipKeyFor,
  sessionKeyFor,
  userKeyFor,
} from '~/server/http/rate-limit';
import { requestIdFor } from '~/server/http/request-id';
import { logger } from '~/server/logging/logger';
import {
  type RateLimitRepository,
  rateLimitRepository,
} from '~/server/repositories/rate-limit';

export type { RateLimitRule };

/** Generous default: a native client can legitimately poll `/api/v1/sync/*` fairly often. */
export const DEFAULT_SESSION_RATE_LIMIT: RateLimitRule = {
  limit: 300,
  windowMs: 5 * 60 * 1000,
};
/** Aggregates traffic across all sessions and devices for one authenticated user. */
export const DEFAULT_USER_RATE_LIMIT: RateLimitRule = {
  limit: 600,
  windowMs: 5 * 60 * 1000,
};
/** Applied everywhere as a floor alongside the per-session limit. */
export const DEFAULT_IP_RATE_LIMIT: RateLimitRule = {
  limit: 600,
  windowMs: 5 * 60 * 1000,
};
/** Shared by mobile OAuth routes, where IP is the only pre-auth signal. */
export const STRICT_IP_RATE_LIMIT: RateLimitRule = {
  limit: 20,
  windowMs: 5 * 60 * 1000,
};

/** Building a merged file reads every part's streams from Strava, and an upload
 * is polled until Strava processed it. Both draw on the request budget that all
 * athletes share, so one athlete may only start a few per window. Continuing an
 * upload that is already processing is not counted. */
export const ACTIVITY_MERGE_RATE_LIMIT = {
  name: 'activity-merge',
  rule: { limit: 10, windowMs: 15 * 60 * 1000 },
} satisfies { name: string; rule: RateLimitRule };

export interface RateLimitBoundaryOptions {
  /** A human-readable `"METHOD /path"` label, used only for logging. */
  route: string;
  repo?: Pick<RateLimitRepository, 'incrementAndGet' | 'incrementManyAndGet'>;
  now?: () => Date;
  sessionRule?: RateLimitRule;
  userRule?: RateLimitRule;
  ipRule?: RateLimitRule;
  /** An additional IP bucket shared only by routes with the same group name. */
  ipGroup?: { name: string; rule: RateLimitRule };
  /** An additional per-user bucket shared only by routes with the same group
   * name. Needs `resolveUserId`. */
  userGroup?: { name: string; rule: RateLimitRule };
  /** Resolve an authenticated user for routes that have one; omit on pre-auth routes. */
  resolveUserId?: (request: Request) => Promise<string | null>;
  onLimited?: (info: {
    scope: 'session' | 'user' | 'ip';
    requestId: string;
    route: string;
  }) => void;
}

/**
 * Wraps a `/api/v1/*` Route Handler with a rate-limit check (issue #127).
 *
 * Fixed-window counters are stored in Convex through the shared repository
 * (`~/server/repositories/rate-limit.ts`). See
 * docs/api-compatibility-and-deprecation.md for the public API policy.
 *
 * Three independent limits apply to authenticated routes, any of which can
 * reject a request:
 * - **Per-session**: keyed by a hash of the caller's credential (bearer
 *   token or session cookie) - see `sessionKeyFor`.
 * - **Per-user**: keyed by a hash of the authenticated user id and shared by
 *   all of that user's sessions/devices. Routes opt into this check by
 *   providing `resolveUserId`; genuinely pre-auth routes omit it. Routes that
 *   spend a scarce shared resource can add a stricter per-user group.
 * - **Per-IP**: a floor that also covers requests with no credential yet.
 *   Higher-risk routes can add a stricter shared IP group without letting
 *   ordinary sync traffic consume that group's allowance.
 *
 * A rejected request never reaches the inner handler and always uses the
 * stable v1 error envelope with the documented `rate_limited` code (`429`,
 * `retryable: true`, plus a `Retry-After` header).
 */
export function withApiV1RateLimit(
  handler: (request: Request) => Promise<Response>,
  options: RateLimitBoundaryOptions,
) {
  const repo = options.repo ?? rateLimitRepository;
  const now = options.now ?? (() => new Date());
  const sessionRule = options.sessionRule ?? DEFAULT_SESSION_RATE_LIMIT;
  const userRule = options.userRule ?? DEFAULT_USER_RATE_LIMIT;
  const ipRule = options.ipRule ?? DEFAULT_IP_RATE_LIMIT;
  const onLimited = options.onLimited ?? (() => undefined);

  return async function rateLimited(request: Request): Promise<Response> {
    const requestId = requestIdFor(request);
    const nowValue = now();

    const checks: Array<{
      scope: 'session' | 'ip';
      key: string;
      rule: RateLimitRule;
    }> = [];
    const sessionKey = sessionKeyFor(request);
    if (sessionKey)
      checks.push({ scope: 'session', key: sessionKey, rule: sessionRule });
    const ipKey = ipKeyFor(request);
    if (ipKey) {
      checks.push({ scope: 'ip', key: ipKey, rule: ipRule });
      if (options.ipGroup) {
        checks.push({
          scope: 'ip',
          key: `${ipKey}:group:${options.ipGroup.name}`,
          rule: options.ipGroup.rule,
        });
      }
    }

    const enforce = async (
      scope: 'session' | 'user' | 'ip',
      key: string,
      rule: RateLimitRule,
      count?: number,
    ): Promise<Response | null> => {
      const decision = await evaluateRateLimit(
        count === undefined ? repo : { incrementAndGet: async () => count },
        key,
        rule,
        nowValue,
      );
      if (decision.allowed) return null;

      onLimited({ scope, requestId, route: options.route });
      logger.warn('[ApiV1] rate limit exceeded', {
        route: options.route,
        scope,
        requestId,
        limit: decision.limit,
        retryAfterSeconds: decision.retryAfterSeconds,
      });
      return Response.json(
        errorEnvelope(
          'rate_limited',
          'Too many requests. Please slow down and try again later.',
          { requestId, retryable: true },
        ),
        {
          status: 429,
          headers: { 'Retry-After': String(decision.retryAfterSeconds) },
        },
      );
    };

    const counts =
      checks.length > 0 && repo.incrementManyAndGet
        ? await repo.incrementManyAndGet(
            checks.map(({ key, rule }) => ({
              key,
              windowStart:
                Math.floor(nowValue.getTime() / rule.windowMs) * rule.windowMs,
              limit: rule.limit,
            })),
          )
        : undefined;
    for (let i = 0; i < checks.length; i++) {
      const check = checks[i]!;
      if (counts && counts[i] === undefined)
        throw new Error('Incomplete rate limit result');
      const limitedResponse = await enforce(
        check.scope,
        check.key,
        check.rule,
        counts?.[i],
      );
      if (limitedResponse) return limitedResponse;
    }

    if (options.resolveUserId) {
      const userId = await options.resolveUserId(request);
      const userKey = userId ? userKeyFor(userId) : null;
      if (userKey) {
        const limitedResponse = await enforce('user', userKey, userRule);
        if (limitedResponse) return limitedResponse;
        if (options.userGroup) {
          const { name, rule } = options.userGroup;
          const groupResponse = await enforce(
            'user',
            `${userKey}:group:${name}`,
            rule,
          );
          if (groupResponse) return groupResponse;
        }
      }
    }

    return handler(request);
  };
}
