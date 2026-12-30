// Runs the script of index.html against made-up checks. Start: node --test (from the root of the repository)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const config = JSON.parse(readFileSync(new URL('../services.json', import.meta.url), 'utf8'));
const script = html.match(/<script>\n([\s\S]*?)<\/script>/)[1];
const NOW = Date.parse('2026-12-29T12:00:00Z');
const MIN = 60000, DAY = 1440 * MIN;
const iso = ago => new Date(NOW - ago * MIN).toISOString();
const HEADER = 'timestamp,s_result,s_http,s_time';

// `rows` are [minutes ago, 'up' | 'down', seconds]; `files` replaces whole data files.
async function page(rows, { files = {}, services = [{ id: 's', name: 'Site' }], issues = [] } = {}) {
  const els = {};
  const el = id => (els[id] ??= { style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false }, innerHTML: '', textContent: '', addEventListener() {}, querySelectorAll: () => [] });
  const sorted = [...rows].sort((a, b) => b[0] - a[0]);
  const last = sorted.at(-1);
  const data = {
    'services.json': JSON.stringify({ services }),
    'data/status.json': last ? JSON.stringify({ timestamp: iso(last[0]), services: { s: { status: last[1], response_time_s: last[2] ?? 0.2 } } }) : '{}',
    'data/archives.json': '[]', 'data/incidents.json': JSON.stringify(issues), 'data/maintenance.json': '[]',
    'data/history.csv': [HEADER, ...sorted.map(([ago, s, sec = 0.2]) => `${iso(ago)},${s},${s === 'up' ? 200 : 0},${sec}`)].join('\n'), ...files
  };
  class FakeDate extends Date { constructor(...a) { a.length ? super(...a) : super(NOW); } static now() { return NOW; } }
  const ctx = vm.createContext({ console, Date: FakeDate, setInterval() {}, window: { innerWidth: 1000 },
    document: { getElementById: el, querySelectorAll: () => [], addEventListener() {} },
    fetch: async url => { const text = data[url.split('?')[0]]; return { ok: text !== undefined, text: async () => text, json: async () => JSON.parse(text) }; } });
  vm.runInContext(script.replace('\nrunAll();\n', '\n') + '\nglobalThis.api = { runAll, fmtPct, uptime: () => uptimePct, bars: () => barHistory, badge: () => document.getElementById("globalBadge").className };', ctx);
  await ctx.api.runAll();
  return { ...ctx.api, text: id => (els[id].innerHTML || els[id].textContent).replace(/<[^>]+>/g, ''), html: id => els[id].innerHTML };
}
const every = (step, from, to, status = 'up', sec) => { const out = []; for (let m = from; m < to; m += step) out.push([m, status, sec]); return out; };

test('after 90 minutes the page says that there is no recent check, however slow the real pace is (STM-F-007)', async () => {
  const slow = await page(every(390, 91, 40000));
  assert.match(slow.badge(), /badge-stale/);
  assert.equal(slow.text('globalStatus'), 'No recent check · all services were up 1h 31m ago');
  assert.match(slow.text('servicesGrid'), /Last known state/);
  assert.equal((await page(every(390, 89, 40000))).text('globalStatus'), 'All Systems Operational');
  assert.doesNotMatch(html.replace(/<script>[\s\S]*<\/script>/, ''), /real-time|(?<!aria-)\blive\b/i);
  assert.doesNotMatch(slow.text('servicesGrid'), /live/i);
});

test('the incident box does not contradict the cards (STAL-F-007)', async () => {
  const failed = await page([...every(30, 5, 6000), [6005, 'down'], [6035, 'down'], ...every(30, 6065, 9000)]);
  assert.match(failed.text('incidentsCard'), /No written incident reports in the last 30 days, but some checks failed\.Site: 2 failed checks, the last on 25 Dec/);
  assert.match(failed.text('servicesGrid'), /Last incident: 25 Dec/);
  // Failures on several days: each day is in the box, also below a written report.
  const rows = [...every(30, 5, 6000), [6005, 'down'], ...every(30, 6035, 16000), [16005, 'down'], [16035, 'down'], ...every(30, 16065, 30000), [30005, 'down']];
  assert.match((await page(rows)).text('incidentsCard'), /Site: 4 failed checks, on 08 Dec, 18 Dec \(2\), 25 Dec; the last on 25 Dec at \d\d:\d\d/);
  const issues = [{ title: '[Incident] x', state: 'closed', created_at: iso(30005), closed_at: iso(29975) }];
  assert.match((await page(rows, { issues })).text('incidentsCard'), /Failed checks in the last 30 days\. Site: 4 failed checks, on 08 Dec, 18 Dec \(2\), 25 Dec;/);
  const fine = await page(every(30, 5, 9000));
  assert.match(fine.text('incidentsCard'), /No failed checks and no incident reports/);
  assert.match((await page([])).text('incidentsCard'), /could not be read/);
});

test('checks of a retired address are not counted, and the card says so (STM-F-006)', async () => {
  const services = [{ id: 's', name: 'Site', retired: [{ from: iso(9000), to: iso(3000) }] }];
  const p = await page([...every(30, 5, 3000), ...every(30, 3005, 9000, 'down'), ...every(30, 9005, 20000)], { services });
  assert.equal(p.uptime().s.d90, 100);
  assert.match(p.text('servicesGrid'), /old, retired address\. Those checks failed for that reason and are not counted/);
  assert.match(p.text('servicesGrid'), /Not counted/);
  assert.match(p.text('servicesGrid'), /Last incident: None/);
  assert.match(p.text('incidentsCard'), /No failed checks/);
});

test('the stored history: the two moved services read 100% with the note, nothing else is hidden', async () => {
  const file = f => readFileSync(new URL('../data/' + f, import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('timestamp') || l < '2026-12-29T12').join('\n');
  const names = ['10', '11', '12'].map(m => `history-archive-2026-${m}.csv`);
  const files = Object.fromEntries(names.map(n => ['data/' + n, file(n)]));
  const p = await page([], { services: config.services, files: { ...files, 'data/history.csv': '', 'data/archives.json': '["2026-10","2026-11","2026-12"]' } });
  for (const id of ['ai', 'qstatus']) assert.equal(p.uptime()[id].d90, 100);
  assert.ok(p.uptime()['service-a'].d90 < 100);
  assert.ok(p.uptime()['service-b'].d90 === 100);
});

test('columns are read by name, file by file, and a changed id keeps its older rows (STM-F-010, STM-F-011)', async () => {
  const services = [{ id: 'x', name: 'X' }, { id: 'y', name: 'Y', history_slot: 2 }];
  const files = {
    'data/archives.json': '["2026-12"]',
    'data/history-archive-2026-12.csv': `timestamp,x_result,x_http,x_time,old_result,old_http,old_time\n${iso(60)},up,200,0.1,down,0,0`,
    'data/history.csv': `timestamp,y_result,y_http,y_time,x_result,x_http,x_time\n${iso(30)},down,0,0,up,200,0.1`
  };
  const p = await page([], { services, files });
  assert.equal(p.uptime().x.d7, 100);
  assert.equal(p.uptime().y.d7, 0);
});

test('100% only without one failed check; no data is no figure (STM2-F-001)', async () => {
  const p = await page([...every(30, 5, 20000), [20015, 'down'], ...every(30, 20045, 129000)]);
  assert.equal(p.fmtPct(p.uptime().s.d7), '100%');
  assert.equal(p.fmtPct(p.uptime().s.d90), '99.97%');
  assert.equal(p.fmtPct(99.954), '99.95%');
  assert.equal(p.fmtPct(99.89), '99.8%');
  assert.equal(p.fmtPct(75), '75%');
  assert.equal(p.fmtPct(null), '—');
});

test('a day of dense checks does not outweigh a day of few (STM-F-008)', async () => {
  const p = await page([...every(5, 0, 1440), ...every(180, 1440, 2881, 'down')]);
  assert.ok(Math.abs(p.uptime().s.d7 - 50) < 5, String(p.uptime().s.d7));
});

test('the length of a written incident is not an hour too long (STM2-F-002)', async () => {
  for (const [min, text] of [[59, '59m'], [90, '1h 30m'], [119, '1h 59m'], [1439, '23h 59m']]) {
    const issues = [{ title: '[Incident] x', state: 'closed', created_at: iso(5000), closed_at: iso(5000 - min) }];
    assert.match((await page(every(30, 5, 9000), { issues })).text('incidentsCard'), new RegExp(` · ${text} duration`));
  }
});

test('the bars are also there as a table (STM-F-015)', async () => {
  const table = (await page(every(30, 5, 5000))).html('servicesGrid').match(/<details class="hist"[\s\S]*?<\/details>/)[0];
  assert.match(table, /<summary>Show as table<\/summary>/);
  assert.equal(table.match(/<th scope="row">/g).length, 40);
  // Every line of the tooltip has its column, with the same figures.
  const lines = [...html.matchAll(/<div class="tt-row"><span>([^<]*)</g)].map(m => m[1]);
  assert.equal(lines.length, 7);
  assert.deepEqual([...table.matchAll(/<th scope="col">([^<]*)</g)].map(m => m[1]), ['From', 'To', 'Result', ...lines]);
  const one = (await page([[2, 'up', 0.1], [7, 'up', 0.3], [12, 'up', 0.8], [17, 'down', 0]])).html('servicesGrid');
  assert.match(one.match(/<tbody><tr>[\s\S]*?<\/tr>/)[0].replace(/<[^>]+>/g, '|'), /Outage\|+75%\|+62\.5%\|+400 ms\|+100 ms\|+800 ms\|+4\|+2 \/ 1 \/ 1/);
});
