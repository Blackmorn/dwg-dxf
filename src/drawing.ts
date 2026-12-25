// Прочитаний DWG → плоский перелік простих об'єктів: блоки розкладено, усе на своїх місцях.

import { Lines } from './lines.ts';
import { mmPerUnit } from './units.ts';
import {
  at,
  bulgeArc,
  det,
  ellipsePoints,
  emptyBox,
  grow,
  IDENTITY,
  isUniform,
  move,
  mul,
  plane,
  polyPoints,
  rotate,
  scale,
  splinePoints,
  throughPoints,
  type Box,
  type Matrix,
  type Pt,
  type Pt3,
  type Vertex,
} from './geom.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Об'єкт у тому вигляді, як його віддає бібліотека: поля залежать від виду. */
type Raw = any;

export interface Style {
  layer: string;
  /** Номер кольору AutoCAD (ACI): 256 — «за шаром». */
  color: number;
}
export type Item = Style &
  (
    | { k: 'line'; a: Pt; b: Pt }
    | { k: 'circle'; c: Pt; r: number }
    | { k: 'arc'; c: Pt; r: number; from: number; to: number }
    | { k: 'poly'; pts: Vertex[]; closed: boolean }
    | { k: 'solid'; pts: Pt[] }
    | { k: 'point'; p: Pt }
    | {
        k: 'text';
        p: Pt;
        /** Друга точка: до неї прив'язано текст, вирівняний не за лівим краєм. */
        q?: Pt;
        h: number;
        rotation: number;
        width: number;
        slant: number;
        upsideDown: boolean;
        halign: number;
        valign: number;
        text: string;
      }
  );

export interface Layer {
  name: string;
  color: number;
  off: boolean;
  frozen: boolean;
}

export interface Drawing {
  items: Item[];
  layers: Layer[];
  /** Код одиниць креслення (INSUNITS): 1 — дюйми, 4 — міліметри, 0 — не вказано. */
  units: number;
  /** Що не перенеслося: вид об'єкта в AutoCAD → кількість. */
  skipped: Record<string, number>;
  box: Box;
}

/** Найбільше відхилення кривої, поданої відрізками, мм. */
const TOLERANCE_MM = 0.005;
const MAX_ITEMS = 2_000_000;

export class TooBig extends Error {}

/** Шар для меж штрихування, яких немає серед ліній креслення. */
const HATCH_LAYER = 'HATCH';

/** Рядки MTEXT без службових кодів форматування. */
export function plainLines(s: string): string[] {
  return s
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\\/g, '\u0001')
    .replace(/\\\{/g, '\u0002')
    .replace(/\\\}/g, '\u0003')
    .replace(/\\S([^;]*?)[\^#]([^;]*?);/g, '$1/$2')
    .replace(/\\S([^;]*?);/g, '$1')
    .replace(/\\[ACcFfHhQTWp][^;\\]*;/g, '')
    .replace(/\\[LlOoKkN]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/[{}]/g, '')
    .split(/\\P|\r?\n/)
    .map((l) => l.replace(/\u0001/g, '\\').replace(/\u0002/g, '{').replace(/\u0003/g, '}').trimEnd());
}

/** Межа штрихування як ряд точок. */
function boundary(p: Raw, tol: number): Pt[] {
  if (p.vertices) return polyPoints(p.vertices.map((v: Raw) => ({ x: v.x, y: v.y, bulge: v.bulge ?? 0 })), true, tol);
  const out: Pt[] = [];
  for (const e of p.edges ?? []) {
    let part: Pt[] = [];
    if (e.type === 1) part = [e.start, e.end];
    else if (e.type === 2 || e.type === 3) {
      const u: Pt = e.type === 2 ? { x: e.radius, y: 0 } : e.end;
      const k = e.type === 2 ? 1 : e.lengthOfMinorAxis;
      // За годинниковою стрілкою кути записано дзеркально.
      const dir = e.isCCW === false || e.isCCW === 0 ? -1 : 1;
      let to: number = e.endAngle;
      while (to <= e.startAngle + 1e-9) to += Math.PI * 2;
      part = ellipsePoints(e.center, u, { x: -u.y * k, y: u.x * k }, dir * e.startAngle, dir * to, tol);
    } else if (e.type === 4) part = splinePoints(e.degree, e.knots ?? [], e.controlPoints ?? [], undefined, tol);
    out.push(...part);
  }
  return out;
}

export function flatten(db: Raw): Drawing {
  const units: number = db.header?.INSUNITS ?? 0;
  const tol = TOLERANCE_MM / mmPerUnit(units);
  const blocks = new Map<string, Raw>();
  for (const b of db.tables.BLOCK_RECORD.entries as Raw[]) blocks.set(b.name.toLowerCase(), b);

  const items: Item[] = [];
  const skipped: Record<string, number> = {};
  const box = emptyBox();
  const skip = (type: string) => (skipped[type] = (skipped[type] ?? 0) + 1);

  const add = (e: Item) => {
    if (items.length >= MAX_ITEMS) throw new TooBig();
    items.push(e);
  };
  const seen = (pts: Pt[]) => {
    for (const p of pts) grow(box, p);
  };
  const hatches: { pts: Pt[]; m: Matrix; s: Style }[] = [];
  const good = (...pts: (Pt | undefined)[]) => pts.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));

  function path(pts: Pt[], closed: boolean, m: Matrix, s: Style) {
    const out: Vertex[] = pts.map((p) => ({ ...at(m, p), bulge: 0 }));
    if (closed && out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < 1e-9) out.pop();
    if (out.length < 2 || !good(...out)) return;
    seen(out);
    add({ ...s, k: 'poly', pts: out, closed });
  }

  function round(c: Pt, r: number, from: number, to: number, full: boolean, m: Matrix, s: Style) {
    if (!good(c) || !(r > 0)) return;
    if (!isUniform(m)) {
      path(ellipsePoints(c, { x: r, y: 0 }, { x: 0, y: r }, full ? 0 : from, full ? Math.PI * 2 : to, tol), full, m, s);
      return;
    }
    const cc = at(m, c);
    const rr = r * Math.hypot(m[0], m[1]);
    if (full) {
      grow(box, { x: cc.x - rr, y: cc.y - rr });
      grow(box, { x: cc.x + rr, y: cc.y + rr });
      add({ ...s, k: 'circle', c: cc, r: rr });
      return;
    }
    const turn = Math.atan2(m[1], m[0]);
    // Дзеркало міняє напрям дуги, а в DXF вона завжди йде проти годинникової стрілки.
    const [a, b] = det(m) > 0 ? [turn + from, turn + to] : [turn - to, turn - from];
    seen(ellipsePoints(cc, { x: rr, y: 0 }, { x: 0, y: rr }, a, b, rr / 100));
    add({ ...s, k: 'arc', c: cc, r: rr, from: a, to: b });
  }

  function poly(v: Vertex[], closed: boolean, m: Matrix, s: Style) {
    if (v.length < 2 || !good(...v)) return;
    if (v.some((p) => p.bulge) && !isUniform(m)) {
      path(polyPoints(v, closed, tol), closed, m, s);
      return;
    }
    const flip = det(m) < 0 ? -1 : 1;
    const pts = v.map((p) => ({ ...at(m, p), bulge: p.bulge * flip }));
    seen(polyPoints(pts, closed, tol * 100));
    add({ ...s, k: 'poly', pts, closed });
  }

  function text(t: Raw, m: Matrix, s: Style) {
    const body: string = (t.text ?? '').replace(/[\r\n]+/g, ' ');
    if (!body.trim() || !good(t.startPoint) || !(t.textHeight > 0)) return;
    const r: number = t.rotation ?? 0;
    const u = { x: m[0] * Math.cos(r) + m[2] * Math.sin(r), y: m[1] * Math.cos(r) + m[3] * Math.sin(r) };
    const ul = Math.hypot(u.x, u.y);
    if (!(ul > 0)) return;
    // Висота — складова «догори», перпендикулярна до рядка.
    const tall = Math.abs(det(m)) / ul;
    const flags: number = t.generationFlag ?? 0;
    const aligned = (t.halign ?? 0) !== 0 || (t.valign ?? 0) !== 0;
    const p = at(m, t.startPoint);
    const q = aligned && good(t.endPoint) ? at(m, t.endPoint) : undefined;
    seen([p]);
    add({
      ...s,
      k: 'text',
      p,
      q,
      h: t.textHeight * tall,
      rotation: Math.atan2(u.y, u.x),
      width: ((t.xScale || 1) * ul) / tall,
      slant: t.obliqueAngle ?? 0,
      upsideDown: det(m) < 0 !== ((flags & 4) !== 0),
      halign: q ? (t.halign ?? 0) : 0,
      valign: q ? (t.valign ?? 0) : 0,
      text: body,
    });
  }

  function mtext(e: { text: string; textHeight: number; at: Pt; anchor: number; rotation: number; spacing: number; }, m: Matrix, s: Style) {
    const lines = plainLines(e.text ?? '');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (!lines.length || !good(e.at) || !(e.textHeight > 0)) return;
    const h = e.textHeight;
    const step = (h * 5 * (e.spacing || 1)) / 3;
    const col = (e.anchor - 1) % 3;
    const row = Math.floor((e.anchor - 1) / 3);
    const all = (lines.length - 1) * step + h;
    // Базова лінія першого рядка відносно точки вставки.
    const first = row === 0 ? -h : row === 1 ? all / 2 - h : all - h;
    const local = mul(m, mul(move(e.at.x, e.at.y), rotate(e.rotation)));
    lines.forEach((l, i) => {
      const p = { x: 0, y: first - i * step };
      text({ text: l.trim(), textHeight: h, startPoint: p, endPoint: p, halign: col, valign: 0, rotation: 0 }, local, s);
    });
  }

  function walk(list: Raw[], m: Matrix, inherit: Style, depth: number) {
    for (const e of list) {
      if (e.isVisible === false) {
        skip('INVISIBLE');
        continue;
      }
      const s: Style = {
        // У блоці шар «0» і колір «за блоком» беруться від місця, куди блок вставлено.
        layer: !e.layer || e.layer === '0' ? inherit.layer : e.layer,
        color: e.colorIndex === 0 ? inherit.color : (e.colorIndex ?? 256),
      };
      const ocs = (z?: number) => mul(m, plane(e.extrusionDirection, z));
      switch (e.type as string) {
        case 'LINE':
          if (good(e.startPoint, e.endPoint)) {
            const [a, b] = [at(m, e.startPoint), at(m, e.endPoint)];
            seen([a, b]);
            add({ ...s, k: 'line', a, b });
          }
          break;
        case 'CIRCLE':
          round(e.center, e.radius, 0, 0, true, ocs(e.center?.z), s);
          break;
        case 'ARC': {
          let to: number = e.endAngle;
          while (to <= e.startAngle + 1e-12) to += Math.PI * 2;
          // Дуга, чий кінець збігся з початком, — повне коло: інакше округлення перетворило б її на точку.
          const sweep = to - e.startAngle;
          round(e.center, e.radius, e.startAngle, to, sweep < 1e-6 || sweep > Math.PI * 2 - 1e-6, ocs(e.center?.z), s);
          break;
        }
        case 'LWPOLYLINE':
        case 'POLYLINE2D':
        case 'POLYLINE3D': {
          const flat = e.type !== 'POLYLINE3D';
          // Опорні точки згладженої ламаної (16) на кресленні не видно.
          const v: Vertex[] = (e.vertices ?? [])
            .filter((p: Raw) => e.type === 'LWPOLYLINE' || !((p.flag ?? 0) & 16))
            .map((p: Raw) => ({ x: p.x, y: p.y, bulge: flat ? (p.bulge ?? 0) : 0 }));
          poly(v, ((e.flag ?? 0) & 1) === 1, flat ? ocs(e.elevation) : m, s);
          break;
        }
        case 'SPLINE': {
          let pts = splinePoints(e.degree ?? 3, e.knots ?? [], e.controlPoints ?? [], e.weights, tol);
          if (!pts.length) pts = throughPoints(e.fitPoints ?? [], tol);
          if (pts.length < 2) skip('SPLINE');
          else {
            const [a, b] = [pts[0], pts[pts.length - 1]];
            path(pts, pts.length > 3 && Math.hypot(a.x - b.x, a.y - b.y) < tol / 10, m, s);
          }
          break;
        }
        case 'ELLIPSE': {
          const u: Pt = e.majorAxisEndPoint;
          if (!good(e.center, u)) break;
          // Мала вісь = нормаль × велика вісь.
          const up = (e.extrusionDirection?.z ?? 1) < 0 ? -1 : 1;
          const v = { x: -u.y * e.axisRatio * up, y: u.x * e.axisRatio * up };
          const from: number = e.startAngle ?? 0;
          let to: number = e.endAngle ?? Math.PI * 2;
          while (to <= from + 1e-9) to += Math.PI * 2;
          path(ellipsePoints(e.center, u, v, from, to, tol), to - from > Math.PI * 2 - 1e-6, m, s);
          break;
        }
        case 'TEXT':
          text(e, ocs(), s);
          break;
        case 'MTEXT': {
          const dir: Pt | undefined = e.direction;
          const turned = dir && Math.hypot(dir.x, dir.y) > 1e-9 ? Math.atan2(dir.y, dir.x) : (e.rotation ?? 0);
          mtext(
            {
              text: e.text,
              textHeight: e.textHeight,
              at: e.insertionPoint,
              anchor: e.attachmentPoint || 1,
              rotation: turned,
              spacing: e.lineSpacing,
            },
            m,
            s,
          );
          break;
        }
        case 'POINT':
          if (good(e.position)) {
            const p = at(m, e.position);
            seen([p]);
            add({ ...s, k: 'point', p });
          }
          break;
        case 'SOLID':
        case 'TRACE': {
          const c: Pt[] = [e.corner1, e.corner2, e.corner3, e.corner4 ?? e.corner3];
          if (!good(...c)) break;
          const pts = c.map((p) => at(ocs(), p));
          seen(pts);
          add({ ...s, k: 'solid', pts });
          break;
        }
        case '3DFACE': {
          const c: Pt[] = [e.corner1, e.corner2, e.corner3, e.corner4].filter(Boolean);
          path(c, true, m, s);
          break;
        }
        case 'LEADER':
          path(e.vertices ?? [], false, m, s);
          break;
        case 'MULTILEADER': {
          for (const sec of e.leaderSections ?? []) {
            const end: Pt | undefined = sec.lastLeaderLinePoint;
            const shelf = end && sec.doglegVector ? [{ x: end.x + sec.doglegVector.x * (sec.doglegLength ?? 0), y: end.y + sec.doglegVector.y * (sec.doglegLength ?? 0) }] : [];
            for (const l of sec.leaderLines ?? []) path([...l.vertices, ...(end ? [end] : []), ...shelf], false, m, s);
          }
          if (e.textContent && e.textAnchor) {
            const d: Pt = e.textDirection ?? { x: 1, y: 0 };
            mtext(
              {
                text: e.textContent,
                textHeight: e.textHeight,
                at: e.textAnchor,
                // Тут лише 1–3: зліва, посередині, справа; точка — вгорі.
                anchor: e.textAttachmentPoint || 1,
                rotation: Math.atan2(d.y, d.x),
                spacing: e.textLineSpacingFactor,
              },
              m,
              s,
            );
          }
          break;
        }
        case 'DIMENSION':
        case 'ACAD_TABLE':
        case 'TABLE': {
          // Готовий малюнок розміру чи таблиці AutoCAD тримає в окремому блоці, уже на своєму місці.
          const b = blocks.get(String(e.name ?? '').toLowerCase());
          if (!b?.entities?.length || depth > 16) skip(e.type);
          else walk(b.entities.filter((x: Raw) => x.type !== 'POINT'), e.type === 'DIMENSION' ? m : mul(m, move(e.insertionPoint?.x ?? 0, e.insertionPoint?.y ?? 0)), s, depth + 1);
          break;
        }
        case 'INSERT': {
          const b = blocks.get(String(e.name ?? '').toLowerCase());
          if (!b || depth > 16) {
            skip('INSERT');
            break;
          }
          const p: Pt3 = e.insertionPoint ?? { x: 0, y: 0 };
          const base: Pt = b.basePoint ?? { x: 0, y: 0 };
          const place = mul(ocs(p.z), mul(move(p.x, p.y), rotate(e.rotation ?? 0)));
          const inner = mul(scale(e.xScale || 1, e.yScale || 1), move(-base.x, -base.y));
          for (let c = 0; c < Math.max(1, e.columnCount ?? 1); c++)
            for (let r = 0; r < Math.max(1, e.rowCount ?? 1); r++)
              walk(b.entities ?? [], mul(place, mul(move(c * (e.columnSpacing ?? 0), r * (e.rowSpacing ?? 0)), inner)), s, depth + 1);
          for (const a of e.attribs ?? []) if (!((a.flags ?? 0) & 1) && a.text?.text) text(a.text, mul(m, plane(a.text.extrusionDirection)), s);
          break;
        }
        case 'HATCH':
          skip('HATCH');
          for (const p of e.boundaryPaths ?? []) hatches.push({ pts: boundary(p, tol), m: ocs(), s: { layer: HATCH_LAYER, color: 256 } });
          break;
        // Шаблон напису в блоці й рамка вигляду на аркуші — не частина креслення.
        case 'ATTDEF':
        case 'ATTRIB':
        case 'VIEWPORT':
          break;
        default:
          skip(e.type);
      }
    }
  }

  const model = blocks.get('*model_space');
  walk(model?.entities ?? db.entities ?? [], IDENTITY, { layer: '0', color: 256 }, 0);

  // Межа штрихування здебільшого повторює вже накреслені лінії: друга така сама лінія змусила б лазер різати двічі.
  if (hatches.length) {
    const drawn = new Lines(items.flatMap((e) => (e.k === 'text' || e.k === 'point' ? [] : [outline(e, tol)])));
    for (const h of hatches) {
      const pts = h.pts.map((p) => at(h.m, p));
      if (!good(...pts)) continue;
      for (const run of drawn.missing(pts, 0.05 / mmPerUnit(units))) path(run, run.length === pts.length, IDENTITY, h.s);
    }
  }

  const used = new Set(items.map((e) => e.layer));
  const layers: Layer[] = (db.tables.LAYER.entries as Raw[])
    .filter((l) => used.has(l.name) || l.name === '0')
    .map((l) => ({ name: l.name, color: Math.abs(l.colorIndex) || 7, off: !!l.off || l.colorIndex < 0, frozen: !!l.frozen }));
  for (const name of used) if (!layers.some((l) => l.name === name)) layers.push({ name, color: 7, off: false, frozen: false });

  return { items, layers, units, skipped, box };
}

/** Точки об'єкта для ескізу (написи й точки пропускаються). */
export function outline(e: Item, tol: number): Pt[] {
  switch (e.k) {
    case 'line':
      return [e.a, e.b];
    case 'circle':
      return ellipsePoints(e.c, { x: e.r, y: 0 }, { x: 0, y: e.r }, 0, Math.PI * 2, tol);
    case 'arc':
      return ellipsePoints(e.c, { x: e.r, y: 0 }, { x: 0, y: e.r }, e.from, e.to, tol);
    case 'poly':
      return e.pts.some((p, i) => bulgeArc(p, e.pts[(i + 1) % e.pts.length])) ? polyPoints(e.pts, e.closed, tol) : e.closed ? [...e.pts, e.pts[0]] : e.pts;
    case 'solid':
      return [e.pts[0], e.pts[1], e.pts[3], e.pts[2], e.pts[0]];
    default:
      return [];
  }
}
