import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

// The locale is read once per page, like in a browser, so each one needs its
// own process.
const format = (locale: string) =>
  execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `const f = await import('./src/components/stats/tiles/format.ts');
       const may = new Date(Date.UTC(2026, 4, 3));
       console.log([f.monthName(may), f.weekdayName(1), f.shortDate(may)].join('|'));`,
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: locale, TZ: 'Pacific/Honolulu' },
    },
  ).trim();

void test('Stats month and weekday names follow the system locale without shifting a day', () => {
  assert.equal(format('en_US.UTF-8'), 'May|Tue|May 3');
  assert.equal(format('de_DE.UTF-8'), 'Mai|Di|3. Mai');
});
