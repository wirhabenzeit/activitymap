import assert from 'node:assert/strict';
import { test } from 'node:test';

import { redact, redactHeaders, redactString } from './redact.ts';

void test('redacts session and token values by key name', () => {
  const result = redact({
    sessionToken: 'super-secret-session',
    session: { id: 'abc', userId: 'u1' },
    accessToken: 'strava-access',
    refresh_token: 'strava-refresh',
    verify_token: 'webhook-secret',
    userId: 'u1',
  }) as Record<string, unknown>;

  assert.equal(result.sessionToken, '[redacted]');
  assert.equal(result.session, '[redacted]');
  assert.equal(result.accessToken, '[redacted]');
  assert.equal(result.refresh_token, '[redacted]');
  assert.equal(result.verify_token, '[redacted]');
  assert.equal(result.userId, 'u1');
});

void test('redacts personal activity data by key name', () => {
  const result = redact({
    id: 42,
    name: 'kept-because-not-a-known-pii-key',
    description: 'Ran near my house',
    start_latlng: [47.1, 8.5],
    end_latlng: [47.2, 8.6],
    map_polyline: 'abc123',
  }) as Record<string, unknown>;

  assert.equal(result.id, 42);
  assert.equal(result.name, 'kept-because-not-a-known-pii-key');
  assert.equal(result.description, '[redacted]');
  assert.equal(result.start_latlng, '[redacted]');
  assert.equal(result.end_latlng, '[redacted]');
  assert.equal(result.map_polyline, '[redacted]');
});

void test('redacts nested objects and arrays', () => {
  const result = redact({
    user: { id: 'u1', session: { sessionToken: 'nested-secret' } },
    items: [{ access_token: 'a' }, { access_token: 'b' }],
  }) as {
    user: { session: unknown };
    items: Array<Record<string, unknown>>;
  };

  assert.equal(result.user.session, '[redacted]');
  assert.equal(result.items[0]?.access_token, '[redacted]');
  assert.equal(result.items[1]?.access_token, '[redacted]');
});

void test('redacts Authorization and Cookie headers, keeps other headers', () => {
  const headers = new Headers({
    Authorization: 'Bearer super-secret-token',
    Cookie: 'better-auth.session_token=super-secret-cookie',
    'Content-Type': 'application/json',
  });

  const result = redactHeaders(headers);

  assert.equal(result.authorization, '[redacted]');
  assert.equal(result.cookie, '[redacted]');
  assert.equal(result['content-type'], 'application/json');
});

void test('preserves error name/message/stack without leaking extra fields', () => {
  const error = new Error('boom');
  const result = redact(error) as { name: string; message: string };

  assert.equal(result.name, 'Error');
  assert.equal(result.message, 'boom');
});

void test('handles circular references without throwing', () => {
  const obj: Record<string, unknown> = { id: 1 };
  obj.self = obj;

  assert.doesNotThrow(() => redact(obj));
});

void test('handles a self-referential array without throwing', () => {
  const arr: unknown[] = [1, 2];
  arr.push(arr);

  assert.doesNotThrow(() => redact(arr));
  const result = redact(arr) as unknown[];
  assert.equal(result[2], '[circular]');
});

void test('redacts credential-shaped key=value pairs embedded in strings', () => {
  assert.equal(redactString('Bearer super-secret-token'), 'Bearer [redacted]');
  assert.equal(
    redactString('Authorization: Bearer super-secret-token'),
    'Authorization: [redacted]',
  );
  assert.equal(
    redactString(
      'Cookie: better-auth.session_token=super-secret-cookie; Path=/',
    ),
    'Cookie: [redacted]; Path=/',
  );
  assert.equal(
    redactString('sessionToken=abc123&other=1'),
    'sessionToken=[redacted]&other=1',
  );
  assert.equal(
    redactString('no secrets in this plain message'),
    'no secrets in this plain message',
  );
});

void test('redacts quoted JSON keys, non-Bearer auth schemes, and connection-string credentials', () => {
  assert.equal(
    redactString('{"access_token":"json-secret"}'),
    '{"access_token":"[redacted]"}',
  );
  assert.equal(
    redactString('{"sessionToken":"session-secret"}'),
    '{"sessionToken":"[redacted]"}',
  );
  assert.equal(
    redactString('Authorization: Basic basic-secret'),
    'Authorization: [redacted]',
  );
  assert.ok(
    !redactString('Authorization: Basic basic-secret').includes('basic-secret'),
  );
  assert.equal(
    redactString('database_url=postgres://user:db-secret@host/db'),
    'database_url=postgres://[redacted]@host/db',
  );
  assert.ok(
    !redactString('database_url=postgres://user:db-secret@host/db').includes(
      'db-secret',
    ),
  );
});

void test('redacts secrets embedded in string log arguments passed through redact()', () => {
  const result = redact(
    'Refreshing failed for verify_token=super-secret and access_token=another-secret',
  );

  assert.equal(
    result,
    'Refreshing failed for verify_token=[redacted] and access_token=[redacted]',
  );
});

void test('redacts share link tokens by key name and embedded in URLs (issue #132)', () => {
  const objectResult = redact({
    shareToken: 'raw-capability-token',
    share_token: 'raw-capability-token-2',
    tokenHash: 'sha256-hash-of-token',
  }) as Record<string, unknown>;

  assert.equal(objectResult.shareToken, '[redacted]');
  assert.equal(objectResult.share_token, '[redacted]');
  assert.equal(objectResult.tokenHash, '[redacted]');

  assert.equal(
    redactString('shareToken=abcDEF012-_34567890'),
    'shareToken=[redacted]',
  );
  assert.equal(
    redactString('share_token: "abcDEF012-_34567890"'),
    'share_token: "[redacted]"',
  );

  const urlMessage =
    'Failed to notify recipient of https://app.example.com/share/QWxhZGRpbjpvcGVuU2VzYW1l-_012345 - retrying';
  const redactedUrl = redactString(urlMessage);
  assert.ok(!redactedUrl.includes('QWxhZGRpbjpvcGVuU2VzYW1l-_012345'));
  assert.ok(redactedUrl.includes('/share/[redacted]'));

  const token = 'QWxhZGRpbjpvcGVuU2VzYW1l-_0123456789abcdefg';
  assert.equal(
    redactString(
      `GET /share/recap/${token} from https://app.example/share/recap/${token}/compare?error=x`,
    ),
    'GET /share/recap/[redacted] from https://app.example/share/recap/[redacted]/compare?error=x',
  );

  const bareMessage = 'GET /share/QWxhZGRpbjpvcGVuU2VzYW1l-_012345 200';
  const redactedBare = redactString(bareMessage);
  assert.ok(!redactedBare.includes('QWxhZGRpbjpvcGVuU2VzYW1l-_012345'));
  assert.ok(redactedBare.includes('/share/[redacted]'));
});

void test('redacts secrets embedded in Error message and stack', () => {
  const error = new Error(
    'request failed with Authorization: Bearer super-secret-token',
  );
  error.stack = `Error: request failed\n    at fetch (session_token=leaked-secret-value)`;

  const result = redact(error) as { message: string; stack: string };

  assert.equal(result.message, 'request failed with Authorization: [redacted]');
  assert.ok(!result.stack.includes('leaked-secret-value'));
});
