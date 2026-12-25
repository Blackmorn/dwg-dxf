// Один файл DWG → DXF і дані для картки: ескіз, розміри, що перенеслося.

import { createModule, LibreDwg } from '@mlightcad/libredwg-web';
import { flatten, outline, TooBig, type Drawing } from './drawing.ts';
import { writeDxf } from './dxf.ts';
import { emptyBox, grow, type Box } from './geom.ts';
import { clean, type Gap } from './join.ts';

export type Failure = 'not-dwg' | 'unreadable' | 'damaged' | 'empty' | 'too-big';
export class ConvertError extends Error {
  reason: Failure;
  constructor(reason: Failure) {
    super(reason);
    this.reason = reason;
  }
}

export interface Sketch {
  /** Точки x, y підряд; NaN, NaN — розрив між лініями. */
  color: number;
  xy: Float32Array<ArrayBuffer>;
}
export interface Result {
  dxf: Uint8Array<ArrayBuffer>;
  sketch: Sketch[];
  /** Межі креслення й межі для ескізу: без випадкових об'єктів, що лежать далеко чи завеликі. */
  box: Box;
  view: Box;
  objects: number;
  layers: number;
  units: number;
  skipped: Record<string, number>;
  /** Файл прочитано з серйозними помилками: частини креслення може бракувати. */
  damaged: boolean;
  /** Прибрано дублів і накладок. */
  duplicates: number;
  /** Щілини між кінцями ліній, від найвужчої; x, y — як у ескізі. */
  gaps: Gap[];
}

/** Від цього коду LibreDWG вважає помилку серйозною: у файлі бракує цілих розділів. */
const CRITICAL = 128;
let engine: ReturnType<typeof start> | null = null;
async function start() {
  const wasm = await createModule();
  return { wasm, api: LibreDwg.createByWasmInstance(wasm) };
}
const load = () => (engine ??= start());

export async function readDrawing(bytes: Uint8Array): Promise<Drawing & { damaged: boolean }> {
  if (!/^AC[\d.]{4}/.test(String.fromCharCode(...bytes.subarray(0, 6)))) throw new ConvertError('not-dwg');
  const { wasm, api } = await load();
  // Напряму, а не через dwg_read_data: та ховає код помилки.
  wasm.FS.writeFile('in.dwg', bytes);
  const { data, error } = wasm.dwg_read_file('in.dwg') as { data: number; error: number };
  wasm.FS.unlink('in.dwg');
  if (!data) throw new ConvertError('unreadable');
  try {
    return { ...flatten(api.convert(data)), damaged: error >= CRITICAL };
  } catch (err) {
    throw err instanceof TooBig ? new ConvertError('too-big') : err;
  } finally {
    api.dwg_free(data);
  }
}

/** Де справді лежить креслення: без країв, на які припадає менше двох сотих об'єктів. */
function mainPart(d: Drawing): Box {
  const parts: { b: Box; size: number }[] = [];
  for (const e of d.items) {
    const pts = outline(e, Infinity);
    if (!pts.length) continue;
    const b = emptyBox();
    pts.forEach((p) => grow(b, p));
    parts.push({ b, size: Math.max(b.x1 - b.x0, b.y1 - b.y0) });
  }
  if (parts.length < 20) return d.box;
  const mid = (f: (b: Box) => number, share: number) => {
    const v = parts.map((p) => f(p.b)).sort((a, b) => a - b);
    return v[Math.min(v.length - 1, Math.floor(v.length * share))];
  };
  const x0 = mid((b) => (b.x0 + b.x1) / 2, 0.02);
  const x1 = mid((b) => (b.x0 + b.x1) / 2, 0.98);
  const y0 = mid((b) => (b.y0 + b.y1) / 2, 0.02);
  const y1 = mid((b) => (b.y0 + b.y1) / 2, 0.98);
  const span = Math.max(x1 - x0, y1 - y0) || 1;
  const view = emptyBox();
  for (const { b, size } of parts) {
    const near = b.x1 > x0 - span * 0.5 && b.x0 < x1 + span * 0.5 && b.y1 > y0 - span * 0.5 && b.y0 < y1 + span * 0.5;
    if (near && size < span * 1.5) {
      grow(view, { x: b.x0, y: b.y0 });
      grow(view, { x: b.x1, y: b.y1 });
    }
  }
  return Number.isFinite(view.x0) ? view : d.box;
}

export async function convert(bytes: Uint8Array): Promise<Result> {
  const read = await readDrawing(bytes);
  if (!read.items.length) throw new ConvertError(read.damaged ? 'damaged' : 'empty');
  const { items, duplicates, gaps } = clean(read);
  const d = { ...read, items };
  const view = mainPart(d);
  const tol = Math.max(view.x1 - view.x0, view.y1 - view.y0) / 2000 || 0.1;
  const colorOf = new Map(d.layers.map((l) => [l.name, l.color]));
  const lines = new Map<number, number[]>();
  for (const e of d.items) {
    const color = e.color === 256 ? (colorOf.get(e.layer) ?? 7) : e.color;
    let xy = lines.get(color);
    if (!xy) lines.set(color, (xy = []));
    for (const p of outline(e, tol)) xy.push(p.x - view.x0, p.y - view.y0);
    xy.push(NaN, NaN);
  }
  return {
    dxf: writeDxf(d),
    sketch: [...lines].map(([color, xy]) => ({ color, xy: new Float32Array(xy) })),
    box: d.box,
    view,
    objects: d.items.length,
    layers: new Set(d.items.map((e) => e.layer)).size,
    units: d.units,
    skipped: d.skipped,
    damaged: d.damaged,
    duplicates,
    gaps: gaps.map((g) => ({ ...g, x: g.x - view.x0, y: g.y - view.y0 })),
  };
}
