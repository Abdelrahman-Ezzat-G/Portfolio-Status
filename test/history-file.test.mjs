// The history files keep every value under its own service. Start: node --test (from the root of the repository)
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendRow } from '../scripts/append-history.mjs';

const head = (...ids) => ['timestamp', ...ids.flatMap(id => [`${id}_result`, `${id}_http`, `${id}_time`])].join(',');
const OLD = head('a', 'b', 'c') + '\nt1,up,200,0.1,down,0,0,up,200,0.3\n';
const read = text => { const [h, ...rows] = text.trim().split('\n').map(l => l.split(',')); return rows.map(r => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };

test('removing a service keeps its rows (STM-F-010)', () => {
  const rows = read(appendRow(OLD, head('a', 'c'), 't2,up,200,0.4,down,500,0.6'));
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].b_result, rows[0].c_time], ['down', '0.3']);
  assert.deepEqual([rows[1].a_time, rows[1].b_result, rows[1].c_http], ['0.4', '', '500']);
});
test('a new order and a service added in front keep every value under its own name', () => {
  const rows = read(appendRow(OLD, head('new', 'c', 'a', 'b'), 't2,up,201,1,up,202,2,up,203,3,up,204,4'));
  assert.deepEqual([rows[0].a_http, rows[0].b_result, rows[0].c_time, rows[0].new_result], ['200', 'down', '0.3', '']);
  assert.deepEqual([rows[1].new_http, rows[1].c_http, rows[1].a_http, rows[1].b_http], ['201', '202', '203', '204']);
});
test('a changed id takes over the older columns by their place', () => {
  const text = appendRow(OLD, head('a', 'neutral', 'c'), 't2,up,200,1,up,200,2,up,200,3', [{ id: 'neutral', history_slot: 2 }]);
  assert.equal(text.split('\n')[0], head('a', 'neutral', 'c'));
  assert.equal(read(text)[0].neutral_result, 'down');
  // Never the columns of a service that is still checked.
  assert.ok(appendRow(OLD, head('a', 'b', 'c', 'x'), 't2,1,1,1,2,2,2,3,3,3,4,4,4', [{ id: 'x', history_slot: 2 }]).startsWith(head('a', 'b', 'c', 'x')));
});
test('the usual run only adds its row, and a new file starts with the header', () => {
  assert.equal(appendRow(OLD, head('a', 'b', 'c'), 't2,up,200,1,up,200,2,up,200,3'), OLD + 't2,up,200,1,up,200,2,up,200,3\n');
  assert.equal(appendRow('', head('a'), 't1,up,200,1'), head('a') + '\nt1,up,200,1\n');
  assert.throws(() => appendRow(OLD, head('a'), 't1,up'));
});
