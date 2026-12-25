import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flatten, plainLines, type Item } from '../src/drawing.ts';
import { encode, writeDxf } from '../src/dxf.ts';
import { zip } from '../src/zip.ts';

const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} ≠ ${b}`);
/** Креслення з об'єктів і блоків, як його віддає бібліотека. */
const drawing = (entities: object[], blocks: object[] = [], units = 4) =>
  flatten({ header: { INSUNITS: units }, tables: { LAYER: { entries: [] }, BLOCK_RECORD: { entries: [{ name: '*Model_Space', entities }, ...blocks] } } });
const only = <K extends Item['k']>(items: Item[], k: K) => items.filter((e): e is Extract<Item, { k: K }> => e.k === k);
const circle = (x: number, y: number, radius: number, more = {}) => ({ type: 'CIRCLE', layer: '0', center: { x, y, z: 0 }, radius, ...more });

test('блок стає на місце з поворотом і масштабом, шар «0» береться від вставки', () => {
  const d = drawing(
    [{ type: 'INSERT', name: 'B', layer: 'ШОВ', insertionPoint: { x: 100, y: 50 }, xScale: 2, yScale: 2, rotation: Math.PI / 2 }],
    [{ name: 'B', basePoint: { x: 1, y: 0 }, entities: [circle(11, 0, 3)] }],
  );
  const [c] = only(d.items, 'circle');
  near(c.c.x, 100);
  near(c.c.y, 70);
  near(c.r, 6);
  assert.equal(c.layer, 'ШОВ');
});

test('дзеркальна вставка: дуга лишається на своєму боці', () => {
  const arc = { type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 };
  const d = drawing([{ type: 'INSERT', name: 'B', layer: '0', insertionPoint: { x: 0, y: 0 }, xScale: -1, yScale: 1 }], [{ name: 'B', entities: [arc] }]);
  const [a] = only(d.items, 'arc');
  near(Math.cos((a.from + a.to) / 2), -Math.SQRT1_2);
  near(Math.sin((a.from + a.to) / 2), Math.SQRT1_2);
  near(a.to - a.from, Math.PI / 2);
});

test('об’єкт із віссю (0, 0, −1) віддзеркалено по X', () => {
  const [c] = only(drawing([circle(5, 2, 1, { extrusionDirection: { x: 0, y: 0, z: -1 } })]).items, 'circle');
  near(c.c.x, -5);
  near(c.c.y, 2);
});

test('дуга, чий кінець збігся з початком, — повне коло', () => {
  const at = (endAngle: number) => drawing([{ type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: 7, startAngle: 4.7, endAngle }]).items[0].k;
  assert.equal(at(4.7), 'circle');
  assert.equal(at(4.7 + 9e-10), 'circle');
  assert.equal(at(4.8), 'arc');
});

test('сплайн лягає на справжню криву в межах 0,005 мм', () => {
  // Чверть кола радіусом 50 — раціональний сплайн другого степеня.
  const d = drawing([
    {
      type: 'SPLINE',
      layer: '0',
      degree: 2,
      knots: [0, 0, 0, 1, 1, 1],
      weights: [1, Math.SQRT1_2, 1],
      controlPoints: [
        { x: 50, y: 0 },
        { x: 50, y: 50 },
        { x: 0, y: 50 },
      ],
    },
  ]);
  const [p] = only(d.items, 'poly');
  p.pts.forEach((v) => near(Math.hypot(v.x, v.y), 50));
  for (let i = 1; i < p.pts.length; i++) {
    const mid = Math.hypot((p.pts[i].x + p.pts[i - 1].x) / 2, (p.pts[i].y + p.pts[i - 1].y) / 2);
    assert.ok(50 - mid < 0.006, `відхилення ${50 - mid}`);
  }
});

test('межа штрихування не подвоює накресленого', () => {
  const v = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ];
  const hatch = { type: 'HATCH', layer: '0', boundaryPaths: [{ vertices: v }] };
  assert.equal(drawing([{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: v }, hatch]).items.length, 1);
  assert.equal(drawing([hatch]).items[0].layer, 'HATCH');
});

test('невідоме не зникає мовчки', () => {
  assert.deepEqual(drawing([{ type: 'IMAGE' }, { type: 'IMAGE' }, circle(0, 0, 1)]).skipped, { IMAGE: 2 });
});

test('MTEXT: службові коди прибрано, рядки збережено', () => {
  assert.deepEqual(plainLines('\\pxqc;{\\fArial|b0;Перша}\\PДруга \\\\ риска'), ['Перша', 'Друга \\ риска']);
});

test('DXF: пари «код — значення», українські літери й невідомі знаки', () => {
  const d = drawing([circle(1.5, 2, 3, { layer: 'ШОВ' })]);
  const s = new TextDecoder('windows-1251').decode(writeDxf(d));
  const lines = s.trimEnd().split('\r\n');
  assert.equal(lines.length % 2, 0);
  assert.equal(lines.at(-1), 'EOF');
  assert.match(s, /\r\nCIRCLE\r\n8\r\nШОВ\r\n10\r\n1\.5\r\n20\r\n2\r\n30\r\n0\r\n40\r\n3\r\n/);
  assert.equal(new TextDecoder().decode(encode('≈')), '\\U+2248');
});

test('архів читається: назви й вміст на місці', async () => {
  const data = new Uint8Array(5000).fill(65);
  const b = new Uint8Array(await (await zip([{ name: 'Гаманець.dxf', data }])).arrayBuffer());
  const v = new DataView(b.buffer);
  const n = v.getUint16(26, true);
  assert.equal(new TextDecoder().decode(b.subarray(30, 30 + n)), 'Гаманець.dxf');
  const packed = b.subarray(30 + n, 30 + n + v.getUint32(18, true));
  const back = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
  assert.deepEqual(new Uint8Array(back), data);
});
