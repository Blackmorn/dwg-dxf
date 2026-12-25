// Чистка перед записом: дублі й накладки прибрано, лінії й дуги, що сходяться кінцями, зшито в ламані,
// замкнені контури замкнено. Зшивається лише те, що на одному шарі й одного кольору.

import { outline, type Drawing, type Item, type Style } from './drawing.ts';
import { bulgeArc, type Pt, type Vertex } from './geom.ts';
import { Lines } from './lines.ts';
import { mmPerUnit } from './units.ts';

/** Кінці, ближчі за це, вважаються однією точкою, мм. */
const JOIN_MM = 0.01;
/** Щілину, не ширшу за це, показуємо людині: сама вона не замикається, мм. */
const GAP_MM = 1;
const TAU = Math.PI * 2;

export interface Gap extends Pt {
  mm: number;
}
export interface Cleaned {
  items: Item[];
  /** Скільки дублів і накладок прибрано. */
  duplicates: number;
  /** Щілини між вільними кінцями: середина (в одиницях креслення) й ширина, мм. */
  gaps: Gap[];
}

type Curve = Extract<Item, { k: 'line' | 'arc' | 'circle' | 'poly' }>;
/** Шматок контуру: відрізок (bulge = 0) або дуга від a до b. */
interface Seg {
  a: Pt;
  b: Pt;
  bulge: number;
  style: Style;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const norm = (a: number) => ((a % TAU) + TAU) % TAU;
const isCurve = (e: Item): e is Curve => e.k === 'line' || e.k === 'arc' || e.k === 'circle' || e.k === 'poly';
const arcOf = (s: Seg) => bulgeArc({ ...s.a, bulge: s.bulge }, s.b);
const length = (pts: Pt[]) => pts.reduce((sum, p, i) => (i ? sum + dist(p, pts[i - 1]) : 0), 0);

/** Фігури, що цілком лежать на інших (не коротших), — дублі. */
function dropCovered(items: Curve[], tol: number): Curve[] {
  const all = items.map((e) => {
    const pts = outline(e, tol / 2);
    return { e, pts, len: length(pts) };
  });
  const drawn = new Lines(
    all.map((x) => x.pts),
    false,
  );
  const keep = new Set<Curve>();
  // Від довших до коротших; серед рівних цілі фігури (коло, замкнена ламана) мають перевагу.
  const whole = (e: Curve) => (e.k === 'circle' || (e.k === 'poly' && e.closed) ? 1 : 0);
  for (const x of [...all].sort((a, b) => (Math.abs(a.len - b.len) > tol ? b.len - a.len : whole(b.e) - whole(a.e)))) {
    if (x.len <= tol || !drawn.missing(x.pts, tol).length) continue;
    keep.add(x.e);
    drawn.add(x.pts);
  }
  return items.filter((e) => keep.has(e));
}

function segments(e: Curve): Seg[] {
  const style = { layer: e.layer, color: e.color };
  if (e.k === 'line') return [{ a: e.a, b: e.b, bulge: 0, style }];
  if (e.k === 'arc') {
    const end = (t: number) => ({ x: e.c.x + e.r * Math.cos(t), y: e.c.y + e.r * Math.sin(t) });
    return [{ a: end(e.from), b: end(e.to), bulge: Math.tan(norm(e.to - e.from) / 4), style }];
  }
  if (e.k !== 'poly') return [];
  const out: Seg[] = [];
  for (let i = 0; i < (e.closed ? e.pts.length : e.pts.length - 1); i++) {
    const a = e.pts[i];
    const b = e.pts[(i + 1) % e.pts.length];
    out.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, bulge: a.bulge, style });
  }
  return out;
}

/** Два відрізки на одній прямій чи дві дуги одного кола, що перекриваються, — один шматок; інакше null. */
function union(s: Seg, t: Seg, tol: number): Seg | null {
  if (!s.bulge && !t.bulge) {
    const [long, short] = dist(s.a, s.b) >= dist(t.a, t.b) ? [s, t] : [t, s];
    const len = dist(long.a, long.b);
    const u = { x: (long.b.x - long.a.x) / len, y: (long.b.y - long.a.y) / len };
    const along = (p: Pt) => (p.x - long.a.x) * u.x + (p.y - long.a.y) * u.y;
    const off = (p: Pt) => Math.abs((p.x - long.a.x) * u.y - (p.y - long.a.y) * u.x);
    if (off(short.a) > tol || off(short.b) > tol) return null;
    const lo = Math.min(along(short.a), along(short.b));
    const hi = Math.max(along(short.a), along(short.b));
    // Дотик кінцями — не накладка: такі відрізки зшиються, а не зіллються.
    if (Math.min(hi, len) - Math.max(lo, 0) <= tol) return null;
    const ends = [long.a, long.b, short.a, short.b].sort((p, q) => along(p) - along(q));
    return { ...long, a: ends[0], b: ends[3] };
  }
  if (!s.bulge || !t.bulge) return null;
  const p = arcOf(s);
  const q = arcOf(t);
  if (!p || !q || dist(p.c, q.c) > tol || Math.abs(p.r - q.r) > tol) return null;
  // Обидві дуги — проти годинникової стрілки: [початок, розхил].
  const ccw = (a: typeof p) => ({ from: norm(a.sweep > 0 ? a.from : a.from + a.sweep), sweep: Math.abs(a.sweep) });
  const [m, n] = [ccw(p), ccw(q)];
  const slack = tol / p.r;
  for (const [first, next] of [
    [m, n],
    [n, m],
  ]) {
    const start = norm(next.from - first.from);
    if (start >= first.sweep - slack) continue;
    const sweep = Math.max(first.sweep, start + next.sweep);
    // Разом виходить повне коло: дві дуги, що його складають, лишаються як є.
    if (sweep >= TAU - slack) return null;
    const end = (a: number) => ({ x: p.c.x + p.r * Math.cos(a), y: p.c.y + p.r * Math.sin(a) });
    return { a: end(first.from), b: end(first.from + sweep), bulge: Math.tan(sweep / 4), style: s.style };
  }
  return null;
}

/** Зливає накладки: відрізки й дуги, що частково лежать один на одному. */
function merge(segs: Seg[], tol: number): Seg[] {
  const points = (s: Seg) => outline({ ...s.style, k: 'poly', closed: false, pts: [{ ...s.a, bulge: s.bulge }, { ...s.b, bulge: 0 }] }, tol);
  const size = Math.max((segs.reduce((sum, s) => sum + dist(s.a, s.b), 0) / Math.max(1, segs.length)) * 2, tol * 10);
  const cells = new Map<string, Set<number>>();
  const out: (Seg | null)[] = [];
  const keys = (s: Seg) => {
    const found = new Set<string>();
    const pts = points(s);
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const k = Math.min(100_000, Math.ceil((dist(a, b) / size) * 2) || 1);
      for (let j = 0; j <= k; j++) found.add(`${Math.floor((a.x + ((b.x - a.x) * j) / k) / size)},${Math.floor((a.y + ((b.y - a.y) * j) / k) / size)}`);
    }
    return found;
  };
  for (let s of [...segs].sort((a, b) => dist(b.a, b.b) - dist(a.a, a.b))) {
    // Злитий шматок стає довшим і може накрити ще когось, тому повторюємо, поки є з ким зливати.
    for (let again = true; again; ) {
      again = false;
      const near = new Set<number>();
      for (const key of keys(s)) for (const n of cells.get(key) ?? []) near.add(n);
      for (const n of near) {
        const other = out[n];
        const one = other && union(other, s, tol);
        if (!one) continue;
        out[n] = null;
        s = one;
        again = true;
        break;
      }
    }
    const n = out.push(s) - 1;
    for (const key of keys(s)) {
      const cell = cells.get(key);
      if (cell) cell.add(n);
      else cells.set(key, new Set([n]));
    }
  }
  return out.filter((s) => s !== null);
}

/** Точки, ближчі за tol, отримують один номер. */
function nodes(tol: number) {
  const cells = new Map<string, number[]>();
  const pts: Pt[] = [];
  return {
    pts,
    of(p: Pt): number {
      const cx = Math.floor(p.x / tol);
      const cy = Math.floor(p.y / tol);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) for (const n of cells.get(`${cx + dx},${cy + dy}`) ?? []) if (dist(pts[n], p) <= tol) return n;
      const n = pts.push(p) - 1;
      const cell = cells.get(`${cx},${cy}`);
      if (cell) cell.push(n);
      else cells.set(`${cx},${cy}`, [n]);
      return n;
    },
  };
}

/** Напрям, у якому шматок виходить зі свого початку (кут). */
const heading = (s: Seg) => Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x) - 2 * Math.atan(s.bulge);
const reverse = (s: Seg): Seg => ({ ...s, a: s.b, b: s.a, bulge: -s.bulge });

/** Зшиває шматки в ланцюги. На розгалуженні спершу пару складають ті, між якими найменше повертати. */
function chain(segs: Seg[], tol: number): { segs: Seg[]; closed: boolean }[] {
  const at = nodes(tol);
  // Кінець шматка: номер 2·i — його початок, 2·i + 1 — кінець.
  const node = segs.flatMap((s) => [at.of(s.a), at.of(s.b)]);
  const meet: number[][] = at.pts.map(() => []);
  node.forEach((n, end) => meet[n].push(end));
  const out = segs.flatMap((s) => [heading(s), heading(reverse(s))]);
  const pair = new Array<number>(node.length).fill(-1);
  for (const ends of meet) {
    const options: [turn: number, a: number, b: number][] = [];
    for (let i = 0; i < ends.length; i++)
      for (let j = i + 1; j < ends.length; j++) {
        const between = Math.abs(Math.atan2(Math.sin(out[ends[i]] - out[ends[j]]), Math.cos(out[ends[i]] - out[ends[j]])));
        options.push([Math.PI - between, ends[i], ends[j]]);
      }
    for (const [, a, b] of options.sort((x, y) => x[0] - y[0]))
      if (pair[a] < 0 && pair[b] < 0) {
        pair[a] = b;
        pair[b] = a;
      }
  }
  const used = new Set<number>();
  const chains: { segs: Seg[]; closed: boolean }[] = [];
  const walk = (start: number) => {
    if (used.has(start >> 1)) return;
    const run: Seg[] = [];
    let end = start;
    let last = start;
    do {
      used.add(end >> 1);
      run.push(end & 1 ? reverse(segs[end >> 1]) : segs[end >> 1]);
      last = end ^ 1;
      end = pair[last];
    } while (end >= 0 && !used.has(end >> 1));
    const closed = node[start] === node[last] && (run.length > 1 || run[0].bulge !== 0);
    // Вершини беруться з вузлів, щоб у ламаній не лишалося мікрощілин.
    let from = node[start];
    let e = start;
    const snapped = run.map((s) => {
      const to = node[e ^ 1];
      const seg = { ...s, a: at.pts[from], b: at.pts[to] };
      from = to;
      e = pair[e ^ 1];
      return seg;
    });
    chains.push({ segs: snapped, closed });
  };
  // Спершу від вільних кінців (незамкнені ланцюги), далі — все, що лишилося, по колу.
  pair.forEach((other, end) => other < 0 && walk(end));
  pair.forEach((_, end) => walk(end));
  return chains;
}

function toItem(run: Seg[], closed: boolean): Item {
  const [s] = run;
  if (run.length === 1 && !closed) {
    const arc = arcOf(s);
    if (!arc) return { ...s.style, k: 'line', a: s.a, b: s.b };
    const to = arc.from + arc.sweep;
    return { ...s.style, k: 'arc', c: arc.c, r: arc.r, from: arc.sweep > 0 ? arc.from : to, to: arc.sweep > 0 ? to : arc.from };
  }
  const pts: Vertex[] = run.map((p) => ({ x: p.a.x, y: p.a.y, bulge: p.bulge }));
  const last = run[run.length - 1].b;
  if (!closed) pts.push({ x: last.x, y: last.y, bulge: 0 });
  return { ...s.style, k: 'poly', pts, closed };
}

export function clean(d: Drawing): Cleaned {
  const unit = mmPerUnit(d.units);
  const tol = JOIN_MM / unit;
  const colorOf = new Map(d.layers.map((l) => [l.name, l.color]));
  const groups = new Map<string, Curve[]>();
  const items: Item[] = [];
  for (const e of d.items) {
    if (!isCurve(e)) {
      items.push(e);
      continue;
    }
    const key = `${e.layer}\u0000${e.color === 256 ? (colorOf.get(e.layer) ?? 7) : e.color}`;
    const g = groups.get(key);
    if (g) g.push(e);
    else groups.set(key, [e]);
  }
  let duplicates = 0;
  const gaps: Gap[] = [];
  for (const group of groups.values()) {
    const kept = dropCovered(group, tol);
    duplicates += group.length - kept.length;
    const open: Seg[] = [];
    for (const e of kept) {
      if (e.k === 'circle') {
        items.push(e);
        continue;
      }
      const segs = segments(e);
      // Замкнена ламана без площі (пройдена туди й назад) — не контур.
      if (e.k === 'poly' && e.closed && !(segs.length > 1 && merge(segs, tol).length * 2 <= segs.length)) items.push(e);
      else for (const s of segs) if (s.bulge || dist(s.a, s.b) > tol) open.push(s);
    }
    const merged = merge(open, tol);
    duplicates += open.length - merged.length;
    const free: Pt[] = [];
    for (const c of chain(merged, tol)) {
      items.push(toItem(c.segs, c.closed));
      const [a, b] = [c.segs[0].a, c.segs[c.segs.length - 1].b];
      // Коротенька риска — не дві сторони щілини.
      if (!c.closed && !(c.segs.length === 1 && dist(a, b) * unit <= GAP_MM)) free.push(a, b);
    }
    free.sort((a, b) => a.x - b.x);
    const near: [mm: number, i: number, j: number][] = [];
    for (let i = 0; i < free.length; i++)
      for (let j = i + 1; j < free.length && (free[j].x - free[i].x) * unit <= GAP_MM; j++) {
        const mm = dist(free[i], free[j]) * unit;
        if (mm > JOIN_MM && mm <= GAP_MM) near.push([mm, i, j]);
      }
    // Кожен кінець належить лише одній щілині — найвужчій.
    const paired = new Set<number>();
    for (const [mm, i, j] of near.sort((a, b) => a[0] - b[0])) {
      if (paired.has(i) || paired.has(j)) continue;
      paired.add(i).add(j);
      gaps.push({ x: (free[i].x + free[j].x) / 2, y: (free[i].y + free[j].y) / 2, mm });
    }
  }
  return { items, duplicates, gaps: gaps.sort((a, b) => a.mm - b.mm) };
}
