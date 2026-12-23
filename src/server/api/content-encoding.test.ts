import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = join(import.meta.dirname, '../..');

void test('routes never compress their own body: Next removes the header that says so', () => {
  const offenders = ['app', 'server'].flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => join(folder, file))
      .filter((file) =>
        /CompressionStream|\.(?:set|append)\(\s*['"]content-encoding|['"]content-encoding['"]\s*:/i.test(
          readFileSync(join(root, file), 'utf8'),
        ),
      ),
  );
  assert.deepEqual(offenders, []);
});
