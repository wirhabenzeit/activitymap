import { pathToFileURL } from 'node:url';

const title = 'Production Convex deployment needs attention';
const marker = '<!-- activitymap-convex-monitor -->';

export function incident(runs, now) {
  // New pushes replace pending runs. The oldest outstanding approval must
  // still alert even during a steady stream of newer builds.
  const latest = runs[0];
  if (!latest) throw new Error('No production deployment history found');
  if (latest.conclusion === 'success') return null;
  const overdue = runs
    .filter(
      (run) =>
        run.status !== 'completed' &&
        now - Date.parse(run.created_at) >= 15 * 60_000,
    )
    .at(-1);
  return overdue ?? (latest.status === 'completed' ? latest : null);
}

export async function monitor(api, now = Date.now()) {
  const workflow =
    '/actions/workflows/convex-production.yml/runs?branch=main&per_page=100';
  const { workflow_runs: runs } = await api(workflow);
  const problem = incident(runs, now);
  if (!problem && runs[0].conclusion !== 'success') return;
  let existing;
  for (let page = 1; ; page++) {
    const issues = await api('/issues?state=open&per_page=100&page=' + page);
    existing = issues.find(
      (issue) =>
        issue.user.login === 'github-actions[bot]' &&
        issue.body?.includes(marker) &&
        !issue.pull_request,
    );
    if (existing || issues.length < 100) break;
  }
  if (!problem) {
    if (existing)
      await api('/issues/' + existing.number, 'PATCH', {
        state: 'closed',
        state_reason: 'completed',
      });
    return;
  }
  const body = [
    marker,
    'Production Convex is overdue or unsuccessful. Check the approval queue and deployment logs.',
    'Run needing attention: ' + problem.html_url,
    'Latest main run: ' + runs[0].html_url,
    'After the latest backend passes, retry any blocked production web build. See docs/operational-runbook.md.',
  ].join('\n\n');
  if (!existing) await api('/issues', 'POST', { title, body });
  else if (existing.body !== body)
    await api('/issues/' + existing.number, 'PATCH', { body });

  return false;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const ok = await monitor(async (path, method = 'GET', body) => {
    const response = await fetch(
      'https://api.github.com/repos/' + process.env.GITHUB_REPOSITORY + path,
      {
        method,
        headers: {
          Authorization: 'Bearer ' + process.env.GH_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!response.ok)
      throw new Error('GitHub deployment monitor HTTP ' + response.status);
    return response.json();
  });
  if (ok === false) {
    console.error(
      '::error::Production Convex deployment needs attention. See the open deployment issue.',
    );
    process.exitCode = 1;
  }
}
