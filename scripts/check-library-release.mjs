import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

const production = 'https://artful-mosquito-425.convex.cloud';

export async function checkRelease(
  env,
  probe = async () => {
    const client = new ConvexHttpClient(production, {
      fetch: (input, init) =>
        fetch(input, { ...init, signal: AbortSignal.timeout(8000) }),
    });
    return client.query(makeFunctionReference('library:capabilities'), {});
  },
  pause = sleep,
) {
  const smoke = env.CONVEX_PRODUCTION_SMOKE === '1';
  if (!smoke && env.VERCEL_ENV !== 'production') return;
  if (
    !smoke &&
    env.ACTIVITYMAP_CONVEX_URL?.trim().replace(/\/$/, '') !== production
  )
    throw new Error(
      'Production web must use the production Convex deployment.',
    );
  // Give the concurrent main deploy time to finish. Never publish on timeout.
  const attempts = smoke ? 3 : 13;
  for (let i = 0; i < attempts; i++) {
    try {
      const result = await probe();
      if (result?.libraryOwner === 1) {
        console.log('Production Convex supports library owner v1.');
        return;
      }
    } catch {
      // A backend predating this probe reports an unknown function.
    }
    if (i + 1 < attempts) await pause(smoke ? 2000 : 15000);
  }
  throw new Error(
    'Cannot verify production library owner v1. Check Production Convex deploy in GitHub Actions, then retry the web build.',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await checkRelease(process.env);
