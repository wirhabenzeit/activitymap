// Runs the native profile on the local Mac through the private local-map-ci
// repository when GitHub assigned no runner to `ios-app`. See "Local Mac
// fallback" in docs/quality-checks.md.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const project = 'wirhabenzeit/activitymap';
const runner = 'wirhabenzeit/local-map-ci';
const statusContexts = {
  pr: 'ios-app (local Mac)',
  full: 'ios-full (local Mac)',
};

const run = promisify(execFile);
const gh = async (...args) =>
  (await run('gh', args, { maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
const api = async (path, ...args) =>
  JSON.parse(await gh('api', `repos/${path}`, ...args));

// GitHub reports a job it could not place as cancelled or failed without steps;
// only its annotation tells that apart from a test failure or a manual cancel.
export function hostedJobState(job, annotations = []) {
  if (!job) return 'missing';
  if (job.status !== 'completed') return 'pending';
  if (job.conclusion === 'success' || job.conclusion === 'skipped')
    return job.conclusion;
  return annotations.some(({ message }) =>
    /was not acquired by Runner/i.test(message ?? ''),
  )
    ? 'no-runner'
    : 'failed';
}

async function readHostedJob(sha) {
  const { check_runs } = await api(
    `${project}/commits/${sha}/check-runs?check_name=ios-app&filter=latest`,
  );
  const job = check_runs[0];
  const annotations = job
    ? await api(`${project}/check-runs/${job.id}/annotations`)
    : [];
  return hostedJobState(job, annotations);
}

export async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv.filter((arg) => arg !== '--'),
    allowPositionals: true,
    options: {
      force: { type: 'boolean', default: false },
      suite: { type: 'string', default: 'pr' },
    },
  });
  const [number] = positionals;
  assert(
    positionals.length === 1 && /^[1-9]\d*$/.test(number),
    'Usage: pnpm ci:local <PR number> [--force] [--suite=pr|full]',
  );
  const context = statusContexts[values.suite];
  assert(context, `Unknown suite: ${values.suite}`);

  const pull = await api(`${project}/pulls/${number}`);
  assert.equal(pull.state, 'open', `#${number} is not open`);
  const sha = pull.head.sha;

  const { behind_by } = await api(
    `${project}/compare/${pull.base.ref}...${sha}`,
  );
  assert.equal(
    behind_by,
    0,
    `#${number} is ${behind_by} commits behind ${pull.base.ref}; update the branch first`,
  );
  if (values.suite === 'pr' && !values.force) {
    const state = await readHostedJob(sha);
    assert.equal(
      state,
      'no-runner',
      `The hosted ios-app job is "${state}", not "no-runner"; pass --force to run anyway`,
    );
  }

  const output = await gh(
    ...['workflow', 'run', 'mac-ci.yml', '--repo', runner],
    ...['-f', `suite=activitymap-ios-${values.suite}`],
    ...['-f', `pr=${number}`, '-f', `sha=${sha}`],
  );
  const id = output.match(/actions\/runs\/(\d+)/)?.[1];
  assert(id, `gh did not return the run it started: ${output}`);
  const url = `https://github.com/${runner}/actions/runs/${id}`;
  console.log(`#${number} at ${sha}: ${url}`);

  const setStatus = (state, description) =>
    gh(
      ...['api', `repos/${project}/statuses/${sha}`, '--silent'],
      ...['-f', `state=${state}`, '-f', `context=${context}`],
      ...['-f', `description=${description}`, '-f', `target_url=${url}`],
    );
  await setStatus('pending', 'Waiting for the local Mac');
  let failures = 0;
  for (;;) {
    await delay(30_000);
    let result;
    try {
      result = await api(`${runner}/actions/runs/${id}`);
      failures = 0;
    } catch (error) {
      // Ride out short network failures; the run continues without us.
      if (++failures >= 10) throw error;
      continue;
    }
    if (result.status !== 'completed') continue;
    const passed = result.conclusion === 'success';
    await setStatus(
      passed ? 'success' : 'failure',
      passed ? 'Passed on the local Mac' : `Local run: ${result.conclusion}`,
    );
    console.log(`Local Mac run finished: ${result.conclusion}`);
    return passed;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).then(
    (passed) => {
      process.exitCode = passed ? 0 : 1;
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
