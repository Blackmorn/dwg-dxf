// Ескіз креслення на полотні.

import type { Result } from './convert.ts';

const FIRST = ['#000', '#f00', '#ff0', '#0f0', '#0ff', '#46f', '#f0f', '#f3f0e8', '#808080', '#c0c0c0'];

/** Колір AutoCAD за номером (ACI). Надто темні підсвітлено: поле ескізу темне. */
function css(aci: number): string {
  if (aci < 10) return FIRST[aci] ?? FIRST[7];
  if (aci >= 250) return `hsl(0 0% ${45 + (aci - 250) * 10}%)`;
  const hue = (Math.floor(aci / 10) - 1) * 15;
  const shade = [100, 80, 60, 50, 30][Math.floor((aci % 10) / 2)];
  const pale = aci % 2 === 1;
  return `hsl(${hue} ${pale ? 60 : 100}% ${Math.max(45, (pale ? 75 : 50) * (shade / 100))}%)`;
}

export function draw(canvas: HTMLCanvasElement, r: Result) {
  const dpr = Math.min(devicePixelRatio || 1, 3);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d')!;
  const pad = Math.min(w, h) * 0.06;
  const bw = r.view.x1 - r.view.x0;
  const bh = r.view.y1 - r.view.y0;
  const k = Math.min((w - pad * 2) / (bw || 1e-9), (h - pad * 2) / (bh || 1e-9));
  const x0 = (w - bw * k) / 2;
  const y0 = (h + bh * k) / 2;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.lineWidth = w > 400 ? 1 : 0.8;
  g.lineJoin = 'round';
  for (const { color, xy } of r.sketch) {
    g.strokeStyle = css(color);
    g.beginPath();
    let pen = false;
    for (let i = 0; i < xy.length; i += 2) {
      if (Number.isNaN(xy[i])) {
        pen = false;
        continue;
      }
      const x = x0 + xy[i] * k;
      const y = y0 - xy[i + 1] * k;
      if (pen) g.lineTo(x, y);
      else g.moveTo(x, y);
      pen = true;
    }
    g.stroke();
  }
  // Щілини обведено, щоб їх було видно навіть на маленькому ескізі.
  g.strokeStyle = '#ff5a4a';
  g.lineWidth = 2;
  for (const p of r.gaps) {
    g.beginPath();
    g.arc(x0 + p.x * k, y0 - p.y * k, w > 400 ? 12 : 6, 0, Math.PI * 2);
    g.stroke();
  }
}
