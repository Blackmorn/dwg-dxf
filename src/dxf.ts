// Запис DXF у версії R12 (AC1009): її відкривають AutoCAD, програми для лазерів, плотерів і верстатів.

import type { Drawing, Item } from './drawing.ts';

const CP1251: Record<string, number> = (() => {
  const map: Record<string, number> = {};
  const decode = new TextDecoder('windows-1251');
  for (let i = 128; i < 256; i++) map[decode.decode(Uint8Array.of(i))] = i;
  return map;
})();

/** Windows-1251; літери, яких у ній немає, — кодом \U+XXXX, його розуміє AutoCAD. */
export function encode(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(s.length * 7);
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 128) out[n++] = c;
    else if (CP1251[s[i]] !== undefined) out[n++] = CP1251[s[i]];
    else for (const h of `\\U+${c.toString(16).toUpperCase().padStart(4, '0')}`) out[n++] = h.charCodeAt(0);
  }
  return out.slice(0, n);
}

const num = (v: number) => {
  const s = v.toFixed(8).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};
const degrees = (r: number) => {
  const d = ((r * 180) / Math.PI) % 360;
  return d < 0 ? d + 360 : d;
};
/** Знаки, яких AutoCAD не дозволяє в назвах шарів. */
const layerName = (s: string) => s.replace(/[<>/\\":;?*|=`,\u0000-\u001f]/g, '_') || '0';
const oneLine = (s: string) => s.replace(/[\u0000-\u001f]/g, ' ');

export function writeDxf(d: Drawing): Uint8Array<ArrayBuffer> {
  const L: string[] = [];
  const g = (code: number, v: string | number) => {
    L.push(String(code), typeof v === 'number' ? num(v) : v);
  };
  const xy = (code: number, p: { x: number; y: number }) => {
    g(code, p.x);
    g(code + 10, p.y);
    g(code + 20, 0);
  };
  const b = Number.isFinite(d.box.x0) ? d.box : { x0: 0, y0: 0, x1: 0, y1: 0 };

  g(0, 'SECTION');
  g(2, 'HEADER');
  g(9, '$ACADVER');
  g(1, 'AC1009');
  g(9, '$DWGCODEPAGE');
  g(3, 'ANSI_1251');
  g(9, '$INSUNITS');
  g(70, String(d.units));
  g(9, '$MEASUREMENT');
  g(70, d.units === 1 || d.units === 2 ? '0' : '1');
  g(9, '$EXTMIN');
  xy(10, { x: b.x0, y: b.y0 });
  g(9, '$EXTMAX');
  xy(10, { x: b.x1, y: b.y1 });
  g(0, 'ENDSEC');

  g(0, 'SECTION');
  g(2, 'TABLES');
  g(0, 'TABLE');
  g(2, 'LTYPE');
  g(70, '1');
  g(0, 'LTYPE');
  g(2, 'CONTINUOUS');
  g(70, '0');
  g(3, 'Solid line');
  g(72, '65');
  g(73, '0');
  g(40, 0);
  g(0, 'ENDTAB');
  g(0, 'TABLE');
  g(2, 'LAYER');
  g(70, String(d.layers.length));
  for (const l of d.layers) {
    g(0, 'LAYER');
    g(2, layerName(l.name));
    g(70, l.frozen ? '1' : '0');
    // Від'ємний колір — вимкнений шар.
    g(62, String(l.off ? -l.color : l.color));
    g(6, 'CONTINUOUS');
  }
  g(0, 'ENDTAB');
  g(0, 'TABLE');
  g(2, 'STYLE');
  g(70, '1');
  g(0, 'STYLE');
  g(2, 'STANDARD');
  g(70, '0');
  g(40, 0);
  g(41, 1);
  g(50, 0);
  g(71, '0');
  g(42, 2.5);
  g(3, 'arial.ttf');
  g(4, '');
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');

  g(0, 'SECTION');
  g(2, 'ENTITIES');
  const head = (type: string, e: Item) => {
    g(0, type);
    g(8, layerName(e.layer));
    if (e.color !== 256) g(62, String(e.color));
  };
  for (const e of d.items) {
    switch (e.k) {
      case 'line':
        head('LINE', e);
        xy(10, e.a);
        xy(11, e.b);
        break;
      case 'circle':
        head('CIRCLE', e);
        xy(10, e.c);
        g(40, e.r);
        break;
      case 'arc':
        head('ARC', e);
        xy(10, e.c);
        g(40, e.r);
        g(50, degrees(e.from));
        g(51, degrees(e.to));
        break;
      case 'point':
        head('POINT', e);
        xy(10, e.p);
        break;
      case 'solid':
        head('SOLID', e);
        e.pts.forEach((p, i) => xy(10 + i, p));
        break;
      case 'poly': {
        const layer = layerName(e.layer);
        head('POLYLINE', e);
        g(66, '1');
        xy(10, { x: 0, y: 0 });
        g(70, e.closed ? '1' : '0');
        for (const p of e.pts) {
          g(0, 'VERTEX');
          g(8, layer);
          xy(10, p);
          if (p.bulge) g(42, p.bulge);
        }
        g(0, 'SEQEND');
        g(8, layer);
        break;
      }
      case 'text':
        head('TEXT', e);
        xy(10, e.p);
        g(40, e.h);
        g(1, oneLine(e.text));
        g(50, degrees(e.rotation));
        if (Math.abs(e.width - 1) > 1e-6) g(41, e.width);
        if (e.slant) g(51, degrees(e.slant));
        g(7, 'STANDARD');
        if (e.upsideDown) g(71, '4');
        if (e.q) {
          g(72, String(e.halign));
          xy(11, e.q);
          g(73, String(e.valign));
        }
        break;
    }
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return encode(L.join('\r\n') + '\r\n');
}
