import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { type ReactElement, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { type StatsActivity, dayFromISODate } from '~/lib/stats/tile-data';
import { statsTiles } from '~/settings/stats-tiles.generated';

import { statsCapabilitiesSchema } from '../../../../scripts/lib/stats-parity-schema';
import { WeekdayRows } from './calendar';
import { PlainBars } from './charts';
import { focusTiles } from './focus';
import { statsFormat, tilePalette } from './format';
import { type TileContext, tileView } from './tiles';

void test('the shared capability matrix matches actual visible and expandable web tiles', () => {
  const contract = statsCapabilitiesSchema.parse(
    JSON.parse(readFileSync('shared/stats-capabilities.v1.json', 'utf8')),
  );
  assert.equal(
    contract.tiles.filter((tile) => tile.visibility === 'visible').length,
    9,
  );
  for (const tile of contract.tiles) {
    const view = tileView(tile.id as (typeof statsTiles)[number]['id']);
    assert.equal(Boolean(view), tile.visibility === 'visible', tile.id);
    assert.equal(view?.expandable ?? false, tile.expandable, tile.id);
  }
  assert.deepEqual(
    contract.tiles
      .filter((tile) => tile.visibility === 'visible')
      .map((tile) => tile.id),
    statsTiles.filter((tile) => tileView(tile.id)).map((tile) => tile.id),
    'section and within-section order must agree with the rendered catalogue',
  );
  assert.deepEqual(
    Object.values(focusTiles).sort(),
    statsTiles
      .filter((tile) => tileView(tile.id)?.expandable)
      .map((tile) => tile.id)
      .sort(),
    'every expandable tile must have a public focus URL',
  );
});

void test('Training volume keeps totals optional and Records exposes both ranges', () => {
  const wide = { ...context, focusWidth: 1100 };
  const volume = renderToStaticMarkup(
    tileView('weeklyVolume')!.detail!(wide, 'distance') as ReactElement,
  );
  assert.match(volume, /Period totals by sport/);
  assert.match(volume, /<details[^>]*data-explorer-data/);
  assert.doesNotMatch(volume, /<details[^>]* open/);
  const records = renderToStaticMarkup(
    tileView('records')!.detail!(wide, undefined) as ReactElement,
  );
  assert.match(records, /aria-label="This year records"/);
  assert.match(records, /aria-label="All time records"/);
  assert.doesNotMatch(records, /aria-label="Records period"/);
  assert.match(records, /Best 30 days/);
  const narrow = renderToStaticMarkup(
    tileView('weeklyVolume')!.detail!(context, 'distance') as ReactElement,
  );
  assert.match(narrow, /Period totals by sport/);
  assert.match(narrow, /<details[^>]*data-explorer-data/);
  assert.doesNotMatch(narrow, /<details[^>]* open/);
});

const today = dayFromISODate('2026-09-01');
const make = (
  date: string,
  sport: StatsActivity['sport'],
  time = 3600,
): StatsActivity => ({
  id: 42,
  name: 'Fixture ride',
  start_date_local: new Date(`${date}T12:00:00Z`),
  sport,
  distance: 10000,
  moving_time: time,
  total_elevation_gain: 100,
});
const context: TileContext = {
  today,
  activities: [make('2025-09-15', 'run'), make('2026-08-31', 'ride', 7200)],
  palette: tilePalette(false),
};

void test('all declared options have renderable summaries and periods', () => {
  for (const tile of statsTiles) {
    const view = tileView(tile.id);
    if (!view) continue;
    for (const option of 'toggle' in tile ? tile.toggle.options : [undefined]) {
      assert.ok(view.period(context, option));
      const summary = view.summary(context, option);
      if (summary) {
        assert.ok(!summary.value.includes('NaN'), `${tile.id}: ${option}`);
        renderToStaticMarkup(createElement('div', null, summary.sub));
      }
      assert.ok(view.face(context, option, false));
      assert.ok(view.face(context, option, true));
    }
  }
});

void test('This week marks typical weekdays and lists the weekly averages when expanded', () => {
  for (const id of [
    'consistency',
    'restDays',
    'typicalWeek',
    'yearPace',
  ] as const)
    assert.equal(tileView(id), null, id);
  const view = tileView('thisWeek')!;
  const render = (expanded: boolean) =>
    renderToStaticMarkup(
      view.face(context, 'distance', expanded) as ReactElement,
    );
  assert.match(render(false), /Lines: a typical day/);
  assert.doesNotMatch(render(false), /Your typical week/);
  const detail = render(true);
  assert.match(detail, /Average of your last 11 full weeks/);
  for (const label of [
    'Moving time',
    'Active days',
    'Distance',
    'Elevation',
    'Activities',
  ])
    assert.match(detail, new RegExp(`>${label}<`));
});

void test('Countries counts, ranks and lists what the activities visited', () => {
  const visit = (date: string, regions: StatsActivity['regions']) => ({
    ...make(date, 'run'),
    regions,
  });
  const view = tileView('countries')!;
  const located: TileContext = {
    ...context,
    activities: [
      visit('2025-09-15', ['CH-GR']),
      visit('2026-02-01', ['CH-VS', 'IT-23']),
      visit('2026-02-02', null),
    ],
  };
  const text = (option: string) => {
    const summary = view.summary(located, option)!;
    return [summary.value, summary.unit, summary.sub];
  };
  assert.deepEqual(text('allTime'), [
    '2',
    'countries',
    '1 new in 2026 · 3 regions',
  ]);
  const render = (expanded: boolean, option = 'allTime') =>
    renderToStaticMarkup(view.face(located, option, expanded) as ReactElement);
  assert.match(render(false), /Switzerland.*>2<.*Italy.*>1</);
  assert.match(render(true), /Switzerland.*Graubünden.*Valais.*Italy/);
  assert.match(render(true), /The regions of 1 activity are not known yet/);
  assert.doesNotMatch(render(true, 'currentYear'), /Graubünden/);

  // Only a dashboard that can filter offers it.
  assert.doesNotMatch(render(true), /<button/);
  for (const expanded of [false, true])
    assert.match(
      renderToStaticMarkup(
        view.face(
          { ...located, onShowRegion: () => undefined },
          'allTime',
          expanded,
        ) as ReactElement,
      ),
      /<button[^>]*aria-label="Show activities in Switzerland on the map"/,
    );

  const home: TileContext = {
    ...context,
    activities: [
      visit('2025-09-15', ['CH-GR']),
      visit('2026-02-01', ['CH-VS']),
    ],
  };
  const summary = view.summary(home, 'allTime')!;
  assert.equal(`${summary.value} ${summary.unit}`, '2 regions');
  assert.equal(summary.sub, 'in Switzerland · 1 new in 2026');
  // Without any region yet the tile says why it is empty.
  assert.match(
    view.summary(
      { ...context, activities: [visit('2026-02-02', null)] },
      'allTime',
    )!.sub as string,
    /not known yet/,
  );
});

void test('all-time sport mix uses the same range for summary, chart and table', () => {
  const view = tileView('sportMix')!;
  const summary = view.summary(context, 'allTime')!;
  assert.equal(summary.value, '67%');
  assert.match(view.period(context, 'allTime'), /All time/);
  const chart = renderToStaticMarkup(
    view.face(context, 'allTime', true) as ReactElement,
  );
  const table = renderToStaticMarkup(
    view.more!(context, 'allTime') as ReactElement,
  );
  assert.match(chart, /Run/);
  assert.match(table, /Run/);
  const inline = renderToStaticMarkup(
    view.more!(
      { ...context, units: 'imperial', inlineDetails: true },
      'allTime',
    ) as ReactElement,
  );
  assert.match(inline, /Run/);
  assert.match(inline, /mi/);
  assert.match(inline, /ft/);
  assert.doesNotMatch(
    renderToStaticMarkup(
      view.more!(
        { ...context, inlineDetails: true },
        'currentYear',
      ) as ReactElement,
    ),
    /Run/,
  );
  assert.doesNotMatch(
    renderToStaticMarkup(
      view.face(context, 'currentYear', true) as ReactElement,
    ),
    /Run/,
  );
});

void test('calendar renders every day in the rolling year with accessible metric values', () => {
  const day = dayFromISODate('2025-09-15');
  const html = renderToStaticMarkup(
    createElement(WeekdayRows, {
      today,
      dominantSport: new Map([[day, 'run' as const]]),
      totals: new Map([
        [day, { count: 1, distance: 10, time: 1, elevation: 100 }],
      ]),
      palette: context.palette,
      colorBy: 'distance',
    }),
  );
  assert.match(html, /Sep 15, 2025: Run, 10 km/);
  assert.equal((html.match(/tabindex="0"/g) ?? []).length, 1);
  assert.equal((html.match(/<button/g) ?? []).length, 366);
});

void test('expanded records retain activity identities for drill-down', () => {
  const view = tileView('records')!;
  const html = renderToStaticMarkup(
    view.detail!(
      { ...context, onOpenActivity: () => undefined },
      undefined,
    ) as ReactElement,
  );
  assert.match(html, /<button[^>]*data-stats-activity-id="42"/);
  assert.match(html, /title="Fixture ride"/);
});

void test('period insights expose daily drill-down and comparable monthly totals in preferred units', () => {
  const sample: TileContext = {
    ...context,
    today: dayFromISODate('2026-08-31'),
    units: 'imperial',
    activities: [{ ...make('2026-08-31', 'run'), id: 10 }],
    onOpenActivity: () => undefined,
    selectedActivityId: 10,
  };
  const month = renderToStaticMarkup(
    tileView('monthVsLastMonth')!.detail!(sample, 'distance') as ReactElement,
  );
  assert.match(month, /Cumulative monthly totals and daily activity/);
  assert.match(month, /Aug 31: 6 mi/);
  assert.match(month, /data-stats-activity-id="10"[^>]*aria-current="true"/);
  const year = renderToStaticMarkup(
    tileView('yearToDate')!.detail!(sample, 'distance') as ReactElement,
  );
  assert.match(
    year,
    /Cumulative yearly totals and monthly activity comparison/,
  );
  assert.match(year, /Aug 2026: 6 mi/);
  assert.match(year, /Your first recorded year/);
  assert.doesNotMatch(year, /previous year: 0 mi/);
  assert.doesNotMatch(year, /Sep 2026:/);
});

void test('opening an activity panel keeps both record periods available in a wide workspace', () => {
  const view = tileView('records')!;
  for (const focusWidth of [540, 340]) {
    const html = renderToStaticMarkup(
      view.detail!(
        { ...context, availableWidth: 1000, focusWidth },
        undefined,
      ) as ReactElement,
    );
    assert.match(html, /aria-label="This year records"/);
    assert.match(html, /aria-label="All time records"/);
    assert.doesNotMatch(html, /aria-label="Records period"/);
  }
  const narrow = renderToStaticMarkup(
    view.detail!(
      { ...context, availableWidth: 402, focusWidth: 402 },
      undefined,
    ) as ReactElement,
  );
  assert.match(narrow, /aria-label="Records period"/);
  assert.doesNotMatch(narrow, /aria-label="All time records"/);
});

void test('record podiums expose three linked activities with medals, retaining only the winner on the dashboard', () => {
  const sample = {
    ...context,
    focusWidth: 1184,
    activities: [30, 20, 10].map((km, index) => ({
      ...make('2026-08-31', 'ride'),
      id: index + 1,
      name: `Podium ride ${index + 1}`,
      distance: km * 1000,
    })),
    onOpenActivity: () => undefined,
  };
  const html = renderToStaticMarkup(
    tileView('records')!.detail!(sample, undefined) as ReactElement,
  );
  for (const id of [1, 2, 3])
    assert.equal(
      (html.match(new RegExp(`data-stats-activity-id="${id}"`, 'g')) ?? [])
        .length,
      6,
    );
  assert.match(html, /Gold · personal best/);
  assert.equal(
    (html.match(/aria-label="Gold · personal best"/g) ?? []).length,
    8,
    'equal time/elevation values share gold',
  );
  assert.equal(
    (html.match(/aria-label="Gold · best this year"/g) ?? []).length,
    8,
  );
  assert.match(html, /Silver · second best/);
  assert.match(html, /Bronze · third best/);
  const selected = renderToStaticMarkup(
    tileView('records')!.detail!(
      { ...sample, selectedActivityId: 2 },
      undefined,
    ) as ReactElement,
  );
  const buttons = selected.match(/<button[^>]*data-stats-activity-id[^>]*>/g)!;
  assert.equal(buttons.length, 18);
  for (const button of buttons) {
    if (button.includes('data-stats-activity-id="2"')) {
      assert.match(button, /aria-current="true"/);
      assert.match(button, /bg-header-background\/10/);
    } else {
      assert.doesNotMatch(button, /aria-current|bg-header-background\/10/);
    }
  }
  assert.doesNotMatch(html, /aria-current="true"/);
  const compact = renderToStaticMarkup(
    tileView('records')!.face(sample, undefined, false) as ReactElement,
  );
  assert.match(compact, /30/);
  assert.doesNotMatch(compact, /Podium ride|Medal|second best|third best/);
});

void test('records wait for a full within-year 30-day window before comparing totals', () => {
  assert.equal(tileView('best30Days'), null);
  const view = tileView('records')!;
  const sample = {
    ...context,
    activities: [
      { ...make('2025-12-31', 'ride'), distance: 100000 },
      make('2026-01-01', 'run'),
    ],
  };
  for (const date of ['2026-01-01', '2026-01-29']) {
    const html = renderToStaticMarkup(
      view.detail!(
        { ...sample, today: dayFromISODate(date) },
        undefined,
      ) as ReactElement,
    );
    assert.match(html, /first complete 30-day window/);
    assert.doesNotMatch(html, /Last 30 days:|%/);
  }
  const html = renderToStaticMarkup(
    view.detail!(
      { ...sample, today: dayFromISODate('2026-01-30') },
      undefined,
    ) as ReactElement,
  );
  assert.match(html, /Best 30 days/);
  assert.match(html, /Jan 1.*Jan 30/);
  assert.match(html, /Last 30 days: 10 km/);
  assert.equal((html.match(/100% of best/g) ?? []).length, 3);
  assert.doesNotMatch(html, /style="width:/);
  assert.doesNotMatch(html, /1100%/);
});

void test('records avoid percentages when a complete window has no recorded metric', () => {
  const html = renderToStaticMarkup(
    tileView('records')!.detail!(
      { ...context, activities: [] },
      undefined,
    ) as ReactElement,
  );
  assert.match(html, /No distance recorded this year/);
  assert.doesNotMatch(html, /NaN|Infinity|%/);
});

void test('expanded Year to date explains where its dotted line leads', () => {
  const view = tileView('yearToDate')!;
  const render = (activities: StatsActivity[]) =>
    renderToStaticMarkup(
      view.detail!({ ...context, activities }, 'count') as ReactElement,
    );
  // Half of 2025's activities came by 1 September, so two become four.
  const seasonal = render([
    make('2025-01-01', 'run'),
    make('2025-12-01', 'run'),
    make('2026-01-01', 'run'),
    make('2026-02-01', 'run'),
  ]);
  assert.match(seasonal, /data-explorer-projection/);
  assert.match(seasonal, /about 4 .*average shape of your past full years/);
  assert.match(render([make('2026-01-01', 'run')]), /daily average/);
  assert.doesNotMatch(render([]), /data-explorer-projection|Dotted line/);
});

void test('expanded training history exposes bounded presets and period totals', () => {
  const view = tileView('weeklyVolume')!;
  const html = renderToStaticMarkup(
    view.detail!(context, 'time') as ReactElement,
  );
  assert.match(html, /Volume grouping/);
  assert.doesNotMatch(
    html,
    /Volume chart style|>Area<|>Bars<|Previous period|Next period/,
  );
  assert.match(html, />By week</);
  assert.match(html, /role="group" aria-label="Volume grouping"/);
  assert.doesNotMatch(html, /role="combobox"/);
  assert.match(html, /2\.0 h/);
  assert.match(html, /Period totals/);
  assert.match(html, /<details[^>]*data-explorer-data/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.doesNotMatch(html, /Latest week incomplete/);
  assert.match(html, /Period totals by sport/);
  assert.match(html, /scope="col"[^>]*>Ride/);
  assert.match(html, /over 12 weeks/);
  assert.equal(view.period(context), '12-week trend');
  assert.match(view.summary(context, 'distance')!.unit, /last 28 days/);
});

void test('calendar history scrolls across years, and mixed days stay identifiable', () => {
  const view = tileView('activityCalendar')!;
  const html = renderToStaticMarkup(
    view.face(context, 'sport', true) as ReactElement,
  );
  assert.match(html, /Activity calendar history/);
  assert.match(html, /data-calendar-scroll/);
  assert.doesNotMatch(
    html,
    /Calendar period|Previous calendar year|Next calendar year|role="combobox"/,
  );
  assert.doesNotMatch(html, /Inspect date|Inspect day|role="dialog"/);
  assert.doesNotMatch(html, /calendar day/);
  const day = dayFromISODate('2024-02-29');
  const mixed = renderToStaticMarkup(
    createElement(WeekdayRows, {
      today: dayFromISODate('2024-12-31'),
      first: dayFromISODate('2024-01-01'),
      selectedDay: day,
      dominantSport: new Map([[day, 'ride' as const]]),
      mixedDays: new Set([day]),
      totals: new Map([
        [day, { count: 2, distance: 20, time: 3, elevation: 200 }],
      ]),
      palette: context.palette,
    }),
  );
  assert.match(mixed, /Feb 29, 2024: Multiple sports, 3.0 h/);
  assert.match(mixed, /repeating-linear-gradient/);
  assert.equal((mixed.match(/aria-pressed="true"/g) ?? []).length, 1);
  assert.match(mixed, /box-shadow:/);
  assert.equal((mixed.match(/<button/g) ?? []).length, 366);
});

void test('month and year expansion retain the current-period comparison without navigation', () => {
  for (const id of ['yearToDate', 'monthVsLastMonth'] as const) {
    const view = tileView(id)!;
    assert.ok(
      view.detail,
      'expansion connects the comparison to period selection',
    );
    for (const option of ['distance', 'time', 'elevation', 'count']) {
      const summary = view.summary(context, option)!;
      assert.match(summary.unit, /so far/);
      for (const expanded of [false, true]) {
        const face = view.face(context, option, expanded) as ReactElement<{
          children: (size: { width: number; height: number }) => ReactElement<{
            series: {
              label: string;
              role: 'current' | 'comparison';
              points: { x: number; y: number }[];
            }[];
          }>;
        }>;
        const { series } = face.props.children({
          width: 378,
          height: 240,
        }).props;
        assert.equal(series.length, 2, 'no older years added on expansion');
        assert.deepEqual(
          series.map((line) => line.label),
          id === 'yearToDate' ? ['2025', '2026'] : ['Aug', 'Sep'],
        );
        assert.equal(
          series.filter((line) => line.role === 'current').length,
          1,
        );
        const current = series.find((line) => line.role === 'current')!;
        assert.equal(
          current.points.at(-1)?.x,
          id === 'yearToDate' ? 244 : 1,
          'current line ends at reporting day',
        );
      }
    }
  }
});

void test('hilliness details retain names and activity links, exclude short/out-of-period activities and use neutral deltas', () => {
  const rows = [
    {
      ...make('2026-08-01', 'trailHike'),
      id: 11,
      name: 'Steep hike',
      distance: 5000,
      total_elevation_gain: 1000,
    },
    {
      ...make('2026-08-02', 'run'),
      id: 12,
      name: 'Too short',
      distance: 4999,
      total_elevation_gain: 5000,
    },
    {
      ...make('2025-08-01', 'trailHike'),
      id: 13,
      name: 'Too old',
      distance: 5000,
      total_elevation_gain: 5000,
    },
    {
      ...make('2026-09-02', 'trailHike'),
      id: 14,
      name: 'Future',
      distance: 5000,
      total_elevation_gain: 5000,
    },
  ];
  const view = tileView('distanceVsElevation')!;
  const sample = {
    ...context,
    activities: rows,
    onOpenActivity: () => undefined,
  };
  const html = renderToStaticMarkup(
    view.detail!(sample, undefined) as ReactElement,
  );
  assert.match(html, /<button/);
  assert.match(html, /Steep hike/);
  assert.match(html, /200\.0/);
  assert.match(html, /m \/ km/);
  assert.doesNotMatch(html, /100 km/);
  assert.equal(view.summary(sample, undefined)!.value, '600.1');
  assert.doesNotMatch(html, /Too short|Too old|Future|<table/);
  const delta = renderToStaticMarkup(
    createElement('div', null, view.summary(sample, undefined)!.sub),
  );
  assert.doesNotMatch(delta, /text-green|text-orange/);
  const empty = renderToStaticMarkup(
    view.detail!({ ...sample, activities: [] }, undefined) as ReactElement,
  );
  assert.match(empty, /No activities with recorded distance and ascent/);
});

void test('sport mix names every represented sport and retains useful phone details', () => {
  const activities = (
    ['ride', 'bcXcSki', 'run', 'trailHike', 'misc'] as const
  ).map((sport) => make('2026-08-31', sport));
  const sample = { ...context, activities };
  const view = tileView('sportMix')!;
  const collapsed = renderToStaticMarkup(
    view.face(sample, 'currentYear', false) as ReactElement,
  );
  const detail = renderToStaticMarkup(
    view.more!(sample, 'currentYear') as ReactElement,
  );
  for (const name of [
    'Ride',
    'BC &amp; XC Ski',
    'Run',
    'Trail / Hike',
    'Miscellaneous',
  ]) {
    assert.match(collapsed, new RegExp(name));
    assert.match(detail, new RegExp(name));
  }
  assert.match(detail, /Moving time/);
  assert.match(detail, /Activities/);
  assert.match(detail, /Distance/);
  assert.match(detail, /Distance and climb/);
  assert.equal(
    view.summary(
      { ...context, activities: [make('2026-08-31', 'ride')] },
      'currentYear',
    )!.sub,
    'One sport represented; no mix to compare',
  );
  assert.equal(
    view.summary({ ...context, activities: [] }, 'currentYear')!.sub,
    'No moving time yet',
  );
});

void test('Records detail starts in the current year and calendar names minority sports', () => {
  const sample = {
    ...context,
    activities: [
      { ...make('2024-01-01', 'ride'), name: 'Older record', distance: 900000 },
      {
        ...make('2026-08-31', 'ride'),
        name: 'Current record',
        distance: 100000,
      },
      { ...make('2026-08-31', 'run', 600), name: 'Short run' },
    ],
  };
  const records = renderToStaticMarkup(
    tileView('records')!.detail!(sample, undefined) as ReactElement,
  );
  assert.match(records, /Records · 2026/);
  assert.match(records, /Current record/);
  assert.doesNotMatch(records, /Older record/);
  assert.match(records, /aria-pressed="true"[^>]*>This year/);
  assert.match(records, /All time/);
  const calendar = renderToStaticMarkup(
    tileView('activityCalendar')!.face(sample, 'sport', true) as ReactElement,
  );
  assert.match(calendar, />Run<\/span>/);
  assert.match(calendar, /Striped: multiple sports/);
});

void test('imperial preferences reach Stats headlines, records and calendar accessibility', () => {
  const sample: TileContext = {
    ...context,
    units: 'imperial',
    dateFormat: 'iso',
  };
  const week = tileView('thisWeek')!.summary(sample, 'distance')!;
  assert.equal(week.unit, 'mi so far');
  const records = renderToStaticMarkup(
    tileView('records')!.detail!(sample, undefined) as ReactElement,
  );
  assert.match(records, /6 mi/);
  assert.match(records, /328 ft/);
  assert.match(records, /2026-08-31/);
  assert.doesNotMatch(records, /10 km|100 m/);
  const calendar = renderToStaticMarkup(
    createElement(WeekdayRows, {
      today,
      dominantSport: new Map([[today, 'ride' as const]]),
      totals: new Map([
        [today, { count: 1, distance: 10, time: 1, elevation: 100 }],
      ]),
      palette: context.palette,
      colorBy: 'distance',
      units: 'imperial',
      dateFormat: 'iso',
    }),
  );
  assert.match(calendar, /2026-09-01: Ride, 6 mi/);
  assert.doesNotMatch(calendar, /10 km/);
  const hilliness = tileView('distanceVsElevation')!.summary(
    sample,
    undefined,
  )!;
  assert.equal(hilliness.unit, 'ft / mi');
});

void test('short-workout bar axes render a distinct half-hour tick', () => {
  const fmt = statsFormat('metric');
  const html = renderToStaticMarkup(
    createElement(PlainBars, {
      rows: [{ x: 'Mon', value: 0.5, highlight: true }],
      width: 400,
      height: 200,
      detail: false,
      compact: true,
      palette: context.palette,
      valueFormat: (value) => fmt.formatWithUnit(value, 'time'),
      axisFormat: (value, step) => fmt.formatShort(value, 'time', step),
    }),
  );
  assert.match(html, />0\.5<\/text>/);
});

void test('expanded month retains empty leap days and disables future dates', () => {
  const reportingDay = dayFromISODate('2024-02-10');
  const html = renderToStaticMarkup(
    tileView('monthVsLastMonth')!.detail!(
      { ...context, today: reportingDay, activities: [] },
      'distance',
    ) as ReactElement,
  );
  assert.equal((html.match(/data-explorer-period=/g) ?? []).length, 29);
  assert.equal((html.match(/aria-disabled="true"/g) ?? []).length, 19);
  assert.match(
    html,
    new RegExp(
      `aria-pressed="true"[^>]*data-explorer-period="${reportingDay}"`,
    ),
  );
  assert.match(html, /No matching activities in this period/);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

void test('expanded hilliness uses measured values within one sport and links the selected month', () => {
  const sample: TileContext = {
    ...context,
    units: 'imperial',
    onOpenActivity: () => undefined,
    activities: [
      {
        ...make('2026-08-01', 'ride'),
        id: 1,
        name: 'Measured ride',
        distance: 100000,
        total_elevation_gain: 1000,
      },
      {
        ...make('2026-08-02', 'ride'),
        id: 2,
        name: 'Unknown ascent',
        distance: 1000000,
        total_elevation_gain: null,
      },
      {
        ...make('2026-08-03', 'trailHike'),
        id: 3,
        name: 'Steep hike',
        distance: 5000,
        total_elevation_gain: 1000,
      },
      {
        ...make('2025-08-01', 'ride'),
        id: 4,
        name: 'Flat ride',
        distance: 100000,
        total_elevation_gain: 0,
      },
    ],
  };
  const html = renderToStaticMarkup(
    tileView('distanceVsElevation')!.detail!(sample, undefined) as ReactElement,
  );
  const { formatHilliness, hillinessUnit } = statsFormat('imperial');
  assert.match(html, new RegExp(formatHilliness(10).replace('.', '\\.')));
  assert.match(html, /ft \/ mi/);
  assert.match(html, /Measured ride/);
  assert.doesNotMatch(html, /Unknown ascent|Steep hike|Flat ride/);
  assert.match(html, /data-stats-activity-id="1"/);
  assert.match(
    html,
    new RegExp(`Previous 12 months: ${formatHilliness(0)} ${hillinessUnit}`),
  );
  assert.doesNotMatch(html, /NaN|Infinity/);
});

void test('month hierarchy tells the comparison story and keeps history secondary', () => {
  const html = renderToStaticMarkup(
    tileView('monthVsLastMonth')!.detail!(
      {
        ...context,
        today: dayFromISODate('2026-09-22'),
        activities: [
          { ...make('2026-09-22', 'ride'), distance: 155000 },
          { ...make('2026-08-01', 'ride'), distance: 18000 },
        ],
      },
      'distance',
    ) as ReactElement,
  );
  assert.match(html, /<h1[^>]*>September 2026<\/h1>/);
  assert.match(html, /155 km/);
  assert.match(html, /through Sep 22/);
  assert.match(html, /137 km ahead of August at this point/);
  assert.match(html, /Distance accumulated/);
  assert.match(html, /Daily distance/);
  assert.doesNotMatch(html, /746%|Shaded:/);
  assert.match(html, /Historical range/);
  assert.match(html, /checked=""/);
  assert.equal((html.match(/data-comparison-row=/g) ?? []).length, 12);
  assert.match(html, /Show data/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert(
    html.indexOf('Selected day activities') <
      html.indexOf('Monthly comparisons'),
  );
});

void test('month comparison avoids a rounded zero lead or deficit', () => {
  for (const delta of [-200, 200]) {
    const html = renderToStaticMarkup(
      tileView('monthVsLastMonth')!.detail!(
        {
          ...context,
          today: dayFromISODate('2026-09-22'),
          activities: [
            { ...make('2026-09-22', 'ride'), distance: 10000 + delta },
            { ...make('2026-08-01', 'ride'), distance: 10000 },
          ],
        },
        'distance',
      ) as ReactElement,
    );
    assert.match(html, /About level with August at this point/);
    assert.doesNotMatch(html, /0 km ahead|0 km behind/);
  }
});

void test('month chart labels reporting date, future dates and pinned day separately', () => {
  const html = renderToStaticMarkup(
    tileView('monthVsLastMonth')!.detail!(
      {
        ...context,
        today: dayFromISODate('2026-09-22'),
        activities: [
          { ...make('2026-09-22', 'ride'), id: 1, distance: 15000 },
          { ...make('2026-09-22', 'ride'), id: 2, distance: 32000 },
        ],
      },
      'distance',
    ) as ReactElement,
  );
  assert.match(html, /As of Sep 22/);
  assert.match(html, /Future days/);
  assert.equal((html.match(/data-future-region=/g) ?? []).length, 1);
  assert.doesNotMatch(html, /data-future-strip/);
  assert.match(html, /data-selected-date/);
  assert.match(html, /data-selected-day-highlight[^>]*stroke="none"/);
  assert.match(html, /data-current-endpoint/);
  assert.match(html, /Sep · 47 km/);
  assert.match(html, /Sep 22 · 47 km · 2 activities/);
  assert.doesNotMatch(html, /Select a day to see its activities/);
  assert.equal((html.match(/data-explorer-period=/g) ?? []).length, 30);
});

void test('year hierarchy aligns its cumulative trend and monthly comparison before history', () => {
  const html = renderToStaticMarkup(
    tileView('yearToDate')!.detail!(
      {
        ...context,
        today: dayFromISODate('2026-09-22'),
        activities: [
          { ...make('2026-09-22', 'ride'), distance: 155000 },
          { ...make('2025-09-01', 'ride'), distance: 18000 },
          make('2024-01-01', 'ride'),
          make('2023-01-01', 'ride'),
        ],
      },
      'distance',
    ) as ReactElement,
  );
  assert.match(html, /<h1[^>]*>2026 so far<\/h1>/);
  assert.match(html, /137 km ahead of 2025 at this point/);
  assert.match(html, /aria-label="Comparison year"/);
  assert.match(html, /Historical range/);
  assert.match(html, /data-explorer-band/);
  assert.match(html, /stroke-width="3.25"/);
  assert.match(html, /data-current-endpoint/);
  assert.match(html, /As of Sep 22/);
  assert.match(html, /Rest of year/);
  assert.match(html, /Monthly distance/);
  assert.match(html, /Sep 2026: 155 km; 2025: 18 km/);
  assert.match(html, /data-selected-date="true"[^>]*>Sep<\/text>/);
  assert.match(html, /Sep 2026 · 155 km · 1 activity/);
  assert.equal((html.match(/data-comparison-row=/g) ?? []).length, 4);
  assert(
    html.indexOf('Selected month activities') <
      html.indexOf('Yearly comparisons'),
  );
  assert.doesNotMatch(html, /grid-cols-\[|NaN|Infinity|data-future-strip/);
});

void test('volume and hilliness put a single chart before the selected period details', () => {
  for (const [id, title, region] of [
    ['weeklyVolume', 'Training volume', 'Selected period activities'],
    ['distanceVsElevation', 'Hilliness', 'Selected month hilliness'],
  ] as const) {
    const html = renderToStaticMarkup(
      tileView(id)!.detail!(context, 'distance') as ReactElement,
    );
    assert.match(html, new RegExp(`<h1[^>]*>${title}</h1>`));
    assert.match(html, /data-selected-date="true"/);
    assert(
      html.indexOf('data-explorer-chart') <
        html.indexOf(`aria-label="${region}"`),
    );
    assert.doesNotMatch(html, /grid-cols-\[|rounded-lg border|NaN|Infinity/);
  }
  const hilliness = renderToStaticMarkup(
    tileView('distanceVsElevation')!.detail!(
      context,
      undefined,
    ) as ReactElement,
  );
  assert.match(hilliness, /Dashed: your distance-weighted average/);
  assert.match(hilliness, /Measured activities/);
});

void test('empty hilliness retains its page heading and back control', () => {
  const html = renderToStaticMarkup(
    tileView('distanceVsElevation')!.detail!(
      {
        ...context,
        activities: [],
        focusControls: {
          back: createElement('button', null, 'Back to stats'),
          metric: null,
        },
      },
      undefined,
    ) as ReactElement,
  );
  assert.match(html, /Back to stats/);
  assert.match(html, /<h1[^>]*>Hilliness<\/h1>/);
  assert.match(html, /No activities with recorded distance and ascent/);
});
