import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Drawing, Item } from '../src/drawing.ts';
import { emptyBox, type Pt } from '../src/geom.ts';
import { clean } from '../src/join.ts';

const s = { layer: '0', color: 256 };
const line = (x0: number, y0: number, x1: number, y1: number, more = {}): Item => ({ ...s, k: 'line', a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, ...more });
const run = (...items: Item[]) => clean({ items, layers: [], units: 4, skipped: {}, box: emptyBox() } satisfies Drawing);
const poly = (e: Item) => {
  assert.equal(e.k, 'poly');
  return e as Extract<Item, { k: 'poly' }>;
};
const square = () => [line(0, 0, 10, 0), line(10, 10, 10, 0), line(10, 10, 0, 10), line(0, 0, 0, 10)];
const corners = (pts: Pt[]) => pts.map((p) => `${p.x},${p.y}`).sort();

test('чотири окремі сторони — один замкнений контур', () => {
  const r = run(...square());
  assert.equal(r.items.length, 1);
  assert.equal(poly(r.items[0]).closed, true);
  assert.deepEqual(corners(poly(r.items[0]).pts), ['0,0', '0,10', '10,0', '10,10']);
});

test('дублі й часткові накладки прибрано', () => {
  const r = run(...square(), line(10, 0, 0, 0), line(2, 0, 7, 0), line(0, 3, 0, 8));
  assert.equal(r.items.length, 1);
  assert.equal(poly(r.items[0]).pts.length, 4);
  assert.equal(r.duplicates, 3);
  const [one] = run(line(0, 0, 6, 0), line(4, 0, 10, 0)).items;
  assert.deepEqual(one, line(0, 0, 10, 0));
});

test('лінії поверх замкненої ламаної зникають, двічі накреслене коло — одне', () => {
  const box: Item = { ...s, k: 'poly', closed: true, pts: [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  const circle: Item = { ...s, k: 'circle', c: { x: 30, y: 0 }, r: 5 };
  const r = run(line(0, 0, 10, 0), box, circle, { ...circle }, { ...s, k: 'arc', c: { x: 30, y: 0 }, r: 5, from: 0, to: 1 });
  assert.deepEqual(r.items.map((e) => e.k).sort(), ['circle', 'poly']);
});

test('дуга з відрізками замикається й лишається дугою', () => {
  const r = run(line(0, 0, 10, 0), { ...s, k: 'arc', c: { x: 5, y: 0 }, r: 5, from: 0, to: Math.PI });
  const p = poly(r.items[0]);
  assert.equal(p.closed, true);
  assert.ok(Math.abs(Math.abs(p.pts.find((v) => v.bulge)!.bulge) - 1) < 1e-9);
});

test('різні шари й кольори не зшиваються', () => {
  assert.equal(run(line(0, 0, 10, 0), line(10, 0, 10, 10, { layer: 'ЗГИН' })).items.length, 2);
  assert.equal(run(line(0, 0, 10, 0), line(10, 0, 10, 10, { color: 1 })).items.length, 2);
});

test('щілину не замикаємо, а називаємо; до 0,01 мм — замикаємо', () => {
  const open = run(...square().slice(0, 3), line(0, 0.4, 0, 10));
  assert.equal(poly(open.items[0]).closed, false);
  assert.equal(open.gaps.length, 1);
  assert.ok(Math.abs(open.gaps[0].mm - 0.4) < 1e-9);
  assert.ok(Math.abs(open.gaps[0].y - 0.2) < 1e-9);
  const shut = run(...square().slice(0, 3), line(0, 0.008, 0, 10));
  assert.equal(poly(shut.items[0]).closed, true);
  assert.deepEqual(shut.gaps, []);
});

test('на розгалуженні контур іде сторонами, а не діагоналлю', () => {
  const r = run(line(0, 0, 10, 10), ...square());
  assert.deepEqual(r.items.map((e) => e.k).sort(), ['line', 'poly']);
  const p = poly(r.items.find((e) => e.k === 'poly')!);
  assert.equal(p.closed, true);
  assert.equal(p.pts.length, 4);
});
