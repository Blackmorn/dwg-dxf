// Плоска геометрія: перетворення, криві у вигляді точок, габарити.

export interface Pt {
  x: number;
  y: number;
}
export interface Pt3 extends Pt {
  z?: number;
}
/** Вершина ламаної; bulge — тангенс чверті кута дуги до наступної вершини (0 — пряма). */
export interface Vertex extends Pt {
  bulge: number;
}

/** x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Спершу n, потім m. */
export const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
export const move = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scale = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];
export const rotate = (r: number): Matrix => [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];

export const at = (m: Matrix, p: Pt): Pt => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export const det = (m: Matrix): number => m[0] * m[3] - m[1] * m[2];

/** Чи лишається коло колом: однаковий масштаб за обома осями, без перекосу. */
export function isUniform(m: Matrix): boolean {
  const u = Math.hypot(m[0], m[1]);
  const v = Math.hypot(m[2], m[3]);
  const top = Math.max(u, v);
  return top > 0 && Math.abs(u - v) < 1e-6 * top && Math.abs(m[0] * m[2] + m[1] * m[3]) < 1e-6 * top * top;
}

/**
 * Площина об'єкта в просторі креслення (правило «довільної осі» з опису DXF), вигляд згори.
 * Об'єкт, віддзеркалений в AutoCAD, має вісь (0, 0, −1): його X дивиться у протилежний бік.
 */
export function plane(n: Pt3 | undefined, elevation = 0): Matrix {
  const nx = n?.x ?? 0;
  const ny = n?.y ?? 0;
  const nz = n?.z ?? 0;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-9) return IDENTITY;
  const [x, y, z] = [nx / len, ny / len, nz / len];
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return z > 0 ? IDENTITY : [-1, 0, 0, 1, 0, 0];
  let ax = Math.abs(x) < 1 / 64 && Math.abs(y) < 1 / 64 ? [z, 0, -x] : [-y, x, 0];
  const al = Math.hypot(ax[0], ax[1], ax[2]);
  ax = ax.map((v) => v / al);
  const ay = [y * ax[2] - z * ax[1], z * ax[0] - x * ax[2]];
  return [ax[0], ax[1], ay[0], ay[1], x * elevation, y * elevation];
}

/** Скільки відрізків на дугу, щоб відхилення не перевищило tol. */
function steps(r: number, sweep: number, tol: number): number {
  if (!(r > tol)) return Math.max(2, Math.ceil(Math.abs(sweep)));
  return Math.min(2000, Math.max(2, Math.ceil(Math.abs(sweep) / (2 * Math.acos(1 - tol / r)))));
}

/** Дуга еліпса: c + u·cos t + v·sin t. Коло — окремий випадок. */
export function ellipsePoints(c: Pt, u: Pt, v: Pt, t0: number, t1: number, tol: number): Pt[] {
  const n = steps(Math.max(Math.hypot(u.x, u.y), Math.hypot(v.x, v.y)), t1 - t0, tol);
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    out.push({ x: c.x + u.x * Math.cos(t) + v.x * Math.sin(t), y: c.y + u.y * Math.cos(t) + v.y * Math.sin(t) });
  }
  return out;
}

/** Дуга ламаної між a і b: центр, радіус, кути (зі знаком напряму). */
export function bulgeArc(a: Vertex, b: Pt): { c: Pt; r: number; from: number; sweep: number } | null {
  const k = a.bulge;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(k) < 1e-9 || Math.hypot(dx, dy) < 1e-12) return null;
  const h = (1 - k * k) / (4 * k);
  const c = { x: (a.x + b.x) / 2 - dy * h, y: (a.y + b.y) / 2 + dx * h };
  return { c, r: Math.hypot(a.x - c.x, a.y - c.y), from: Math.atan2(a.y - c.y, a.x - c.x), sweep: 4 * Math.atan(k) };
}

/** Ламана з дугами як ряд точок. */
export function polyPoints(pts: Vertex[], closed: boolean, tol: number): Pt[] {
  if (!pts.length) return [];
  const out: Pt[] = [{ x: pts[0].x, y: pts[0].y }];
  for (let i = 0; i < (closed ? pts.length : pts.length - 1); i++) {
    const b = pts[(i + 1) % pts.length];
    const arc = bulgeArc(pts[i], b);
    if (arc) out.push(...ellipsePoints(arc.c, { x: arc.r, y: 0 }, { x: 0, y: arc.r }, arc.from, arc.from + arc.sweep, tol).slice(1, -1));
    out.push({ x: b.x, y: b.y });
  }
  return out;
}

/** Точка на B-сплайні (де Бур, з вагами). */
function deBoor(p: number, U: number[], P: Pt[], W: number[] | null, span: number, t: number): Pt {
  const d: [number, number, number][] = [];
  for (let j = 0; j <= p; j++) {
    const q = P[span - p + j];
    const w = W ? W[span - p + j] : 1;
    d.push([q.x * w, q.y * w, w]);
  }
  for (let r = 1; r <= p; r++)
    for (let j = p; j >= r; j--) {
      const lo = U[span - p + j];
      const width = U[span + 1 + j - r] - lo;
      const k = width > 0 ? (t - lo) / width : 0;
      for (let i = 0; i < 3; i++) d[j][i] = d[j - 1][i] * (1 - k) + d[j][i] * k;
    }
  return { x: d[p][0] / d[p][2], y: d[p][1] / d[p][2] };
}

/** Ділити крива(t0..t1) навпіл, поки вона не ляже на хорду в межах tol. */
function subdivide(f: (t: number) => Pt, t0: number, a: Pt, t1: number, b: Pt, tol: number, depth: number, out: Pt[]) {
  const off = (p: Pt) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy);
    if (l < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
    return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / l;
  };
  const tm = (t0 + t1) / 2;
  const m = f(tm);
  const flat = off(m) < tol && off(f(t0 + (t1 - t0) * 0.23)) < tol && off(f(t0 + (t1 - t0) * 0.79)) < tol;
  if (depth <= 0 || flat) {
    out.push(b);
    return;
  }
  subdivide(f, t0, a, tm, m, tol, depth - 1, out);
  subdivide(f, tm, m, t1, b, tol, depth - 1, out);
}

/** B-сплайн як ряд точок із відхиленням не більше tol. Порожньо — якщо дані сплайна неповні. */
export function splinePoints(degree: number, knots: number[], ctrl: Pt[], weights: number[] | undefined, tol: number): Pt[] {
  const n = ctrl.length;
  if (degree < 1 || n < degree + 1 || knots.length < n + degree + 1) return [];
  const W = weights && weights.length === n && weights.every((w) => w > 0) && weights.some((w) => w !== weights[0]) ? weights : null;
  const out: Pt[] = [];
  for (let s = degree; s < n; s++) {
    const [t0, t1] = [knots[s], knots[s + 1]];
    if (!(t1 > t0)) continue;
    const f = (t: number) => deBoor(degree, knots, ctrl, W, s, t);
    const a = f(t0);
    if (!out.length) out.push(a);
    const tm = (t0 + t1) / 2;
    const m = f(tm);
    subdivide(f, t0, a, tm, m, tol, 12, out);
    subdivide(f, tm, m, t1, f(t1), tol, 12, out);
  }
  return out;
}

/** Плавна крива через задані точки (природний кубічний сплайн за довжиною хорд). */
export function throughPoints(pts: Pt[], tol: number): Pt[] {
  const p = pts.filter((q, i) => !i || Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) > 1e-9);
  const n = p.length - 1;
  if (n < 2) return p;
  const t = [0];
  for (let i = 1; i <= n; i++) t.push(t[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y));
  const second = (v: number[]) => {
    const m = new Array<number>(n + 1).fill(0);
    const c = new Array<number>(n + 1).fill(0);
    for (let i = 1; i < n; i++) {
      const h0 = t[i] - t[i - 1];
      const h1 = t[i + 1] - t[i];
      const w = 2 * (h0 + h1) - h0 * c[i - 1];
      c[i] = h1 / w;
      m[i] = (6 * ((v[i + 1] - v[i]) / h1 - (v[i] - v[i - 1]) / h0) - h0 * m[i - 1]) / w;
    }
    for (let i = n - 1; i > 0; i--) m[i] -= c[i] * m[i + 1];
    return m;
  };
  const xs = p.map((q) => q.x);
  const ys = p.map((q) => q.y);
  const mx = second(xs);
  const my = second(ys);
  const out = [p[0]];
  for (let i = 0; i < n; i++) {
    const h = t[i + 1] - t[i];
    const val = (v: number[], m: number[], s: number) => {
      const a = (h - s) / h;
      const b = s / h;
      return a * v[i] + b * v[i + 1] + (((a ** 3 - a) * m[i] + (b ** 3 - b) * m[i + 1]) * h * h) / 6;
    };
    subdivide((s) => ({ x: val(xs, mx, s), y: val(ys, my, s) }), 0, p[i], h, p[i + 1], tol, 12, out);
  }
  return out;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export const emptyBox = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
export function grow(b: Box, p: Pt) {
  if (p.x < b.x0) b.x0 = p.x;
  if (p.x > b.x1) b.x1 = p.x;
  if (p.y < b.y0) b.y0 = p.y;
  if (p.y > b.y1) b.y1 = p.y;
}
