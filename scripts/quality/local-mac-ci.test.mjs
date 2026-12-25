import assert from 'node:assert/strict';
import test from 'node:test';

import { hostedJobState } from './local-mac-ci.mjs';

test('only a job that never got a runner counts as no-runner', () => {
  const starved = [
    {
      message:
        'The job was not acquired by Runner of type hosted even after multiple attempts',
    },
  ];
  const job = (conclusion, status = 'completed') => ({ status, conclusion });
  assert.equal(hostedJobState(job('cancelled'), starved), 'no-runner');
  assert.equal(hostedJobState(job('failure'), starved), 'no-runner');
  assert.equal(hostedJobState(job('cancelled')), 'failed');
  assert.equal(
    hostedJobState(job('failure'), [{ message: 'exit code 1' }]),
    'failed',
  );
  assert.equal(hostedJobState(job('success')), 'success');
  assert.equal(hostedJobState(job('skipped')), 'skipped');
  assert.equal(hostedJobState(job(null, 'queued')), 'pending');
  assert.equal(hostedJobState(undefined), 'missing');
});
