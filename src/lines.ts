// Швидкий пошук: яких частин кривої серед накресленого ще немає.

import type { Pt } from './geom.ts';

export class Lines {
  private cells = new Map<string, number[]>();
  private segs: [Pt, Pt][] = [];
  private size = 1;

  /** paths задають розмір клітинки й одразу вважаються накресленими (insert = false — лише розмір). */
  constructor(paths: Pt[][], insert = true) {
    let total = 0;
    let count = 0;
    for (const p of paths)
      for (let i = 1; i < p.length; i++) {
        count++;
        total += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
      }
    this.size = Math.max((total / Math.max(1, count)) * 2, 1e-6);
    if (insert) paths.forEach((p) => this.add(p));
  }

  add(path: Pt[]) {
    for (let j = 1; j < path.length; j++) {
      const [a, b] = [path[j - 1], path[j]];
      const n = this.segs.push([a, b]) - 1;
      const k = Math.min(100_000, Math.ceil((Math.hypot(b.x - a.x, b.y - a.y) / this.size) * 2) || 1);
      let last = '';
      for (let i = 0; i <= k; i++) {
        const key = this.key(a.x + ((b.x - a.x) * i) / k, a.y + ((b.y - a.y) * i) / k);
        if (key === last) continue;
        last = key;
        const cell = this.cells.get(key);
        if (cell) cell.push(n);
        else this.cells.set(key, [n]);
      }
    }
  }

  private key(x: number, y: number, dx = 0, dy = 0) {
    return `${Math.floor(x / this.size) + dx},${Math.floor(y / this.size) + dy}`;
  }

  private near(p: Pt, tol: number): boolean {
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const n of this.cells.get(this.key(p.x, p.y, dx, dy)) ?? []) {
          const [a, b] = this.segs[n];
          const vx = b.x - a.x;
          const vy = b.y - a.y;
          const l = vx * vx + vy * vy;
          const t = l ? Math.min(1, Math.max(0, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l)) : 0;
          if (Math.hypot(p.x - a.x - vx * t, p.y - a.y - vy * t) <= tol) return true;
        }
    return false;
  }

  /** Шматки кривої, яких серед накресленого немає (у відрізка перевіряються кінці й три точки між ними). */
  missing(pts: Pt[], tol: number): Pt[][] {
    const out: Pt[][] = [];
    let run: Pt[] = [];
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const drawn = [0, 0.25, 0.5, 0.75, 1].every((t) => this.near({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, tol));
      if (drawn) {
        if (run.length) out.push(run);
        run = [];
      } else run.push(...(run.length ? [b] : [a, b]));
    }
    if (run.length) out.push(run);
    return out;
  }
}
