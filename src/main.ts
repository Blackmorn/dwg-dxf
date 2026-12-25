import { mmPerUnit } from './units.ts';
import type { Failure, Result } from './convert.ts';
import { draw } from './sketch.ts';
import type { Reply } from './worker.ts';
import { zip } from './zip.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $<HTMLUListElement>('list');
const all = $<HTMLButtonElement>('all');
const dialog = $<HTMLDialogElement>('big');

interface Job {
  id: number;
  file: File;
  /** Назва майбутнього файлу DXF, без повторів. */
  name: string;
  row: HTMLLIElement;
  result?: Result;
  url?: string;
  failed?: boolean;
}

const FAILURES: Record<Failure | 'slow' | 'dxf' | 'access', string> = {
  'not-dwg': 'Це не файл DWG. Оберіть креслення з розширенням .dwg.',
  unreadable: 'Не вдалося прочитати. Відкрийте файл в AutoCAD, збережіть його ще раз і спробуйте знову.',
  damaged: 'Файл пошкоджено: можливо, він скопіювався не повністю. Скопіюйте його ще раз або відкрийте в AutoCAD командою RECOVER.',
  empty: 'У файлі немає ліній. Можливо, креслення лежить на аркуші, а не в просторі моделі.',
  'too-big': 'Креслення завелике для браузера. Розділіть його на кілька файлів.',
  slow: 'Перетворення тривало понад 2 хвилини, його зупинено. Розділіть креслення на кілька файлів.',
  dxf: 'Це вже DXF, перетворювати не потрібно.',
  access: 'Браузер не зміг відкрити файл. Додайте його ще раз.',
};
const LIMIT_MS = 120_000;

let jobs: Job[] = [];
let nextId = 1;

// ---- Черга: по одному файлу, у фоновому потоці ----

let worker: Worker | null = null;
let busy = false;

function ask(id: number, bytes: ArrayBuffer): Promise<Reply | 'slow'> {
  worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  return new Promise((done) => {
    const finish = (r: Reply | 'slow', broken = false) => {
      clearTimeout(timer);
      w.onmessage = w.onerror = null;
      // Після збою бібліотека може лишитися зіпсованою: наступний файл отримає новий потік.
      if (broken) {
        w.terminate();
        if (worker === w) worker = null;
      }
      done(r);
    };
    const timer = setTimeout(() => finish('slow', true), LIMIT_MS);
    w.onmessage = (e: MessageEvent<Reply>) => finish(e.data, 'fail' in e.data && e.data.fail === 'unreadable');
    w.onerror = () => finish({ id, fail: 'unreadable' }, true);
    w.postMessage({ id, bytes }, [bytes]);
  });
}

async function run() {
  if (busy) return;
  busy = true;
  for (;;) {
    const job = jobs.find((j) => !j.result && !j.failed);
    if (!job) break;
    if (/\.dxf$/i.test(job.file.name)) fail(job, 'dxf');
    else {
      const bytes = await job.file.arrayBuffer().catch(() => null);
      if (!bytes) fail(job, 'access');
      else {
        const r = await ask(job.id, bytes);
        if (r === 'slow') fail(job, 'slow');
        else if ('fail' in r) fail(job, r.fail);
        else if (jobs.includes(job)) show(job, r.ok);
      }
    }
    summary();
  }
  busy = false;
  summary();
}

// ---- Картки ----

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

function add(files: File[]) {
  for (const file of files) {
    const twin = jobs.some((j) => j.file.name === file.name && j.file.size === file.size && j.file.lastModified === file.lastModified);
    if (twin) continue;
    const base = file.name.replace(/\.[^.]*$/, '') || 'креслення';
    let name = `${base}.dxf`;
    for (let n = 2; jobs.some((j) => j.name.toLowerCase() === name.toLowerCase()); n++) name = `${base} (${n}).dxf`;
    const row = el('li', 'file wait');
    const text = el('div', '');
    text.append(el('p', 'name', file.name), el('p', 'info', 'Перетворення…'));
    row.append(el('div', 'sketch'), text);
    list.append(row);
    jobs.push({ id: nextId++, file, name, row });
  }
  summary();
  void run();
}

function fail(job: Job, why: keyof typeof FAILURES) {
  job.failed = true;
  job.row.className = 'file bad';
  job.row.querySelector('.info')!.textContent = FAILURES[why];
}

const number = (v: number) => {
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return v.toLocaleString('uk-UA', { maximumFractionDigits: digits });
};
function size(b: Result['box'], units: number): string {
  const k = mmPerUnit(units);
  // Нерозривні пробіли: розмір не ламається на два рядки.
  return `${number((b.x1 - b.x0) * k)}\u00a0×\u00a0${number((b.y1 - b.y0) * k)}${units ? '\u00a0мм' : ''}`;
}

function notes(r: Result): string[] {
  const out: string[] = [];
  if (r.damaged) out.push('Файл пошкоджено, частини креслення може бракувати. Звірте ескіз з оригіналом.');
  const { HATCH = 0, INVISIBLE = 0, IMAGE = 0, OLE2FRAME = 0, OLEFRAME = 0, ...rest } = r.skipped;
  if (!r.units) out.push('Одиниці у файлі не вказано: перевірте розмір.');
  const span = (b: Result['box']) => Math.max(b.x1 - b.x0, b.y1 - b.y0);
  if (span(r.box) > span(r.view) * 1.5) out.push(`Далеко від креслення є ще об’єкти. Розмір разом із ними: ${size(r.box, r.units)}.`);
  if (r.duplicates) out.push(`Прибрано дублів і накладок: ${r.duplicates.toLocaleString('uk-UA')}.`);
  if (HATCH) out.push('Штрихування — лише контури, на шарі HATCH.');
  const lost = [
    ['картинки', IMAGE],
    ['вставлені документи', OLE2FRAME + OLEFRAME],
    ['приховані об’єкти', INVISIBLE],
    ['інші об’єкти', Object.values(rest).reduce((a, b) => a + b, 0)],
  ].filter(([, n]) => n);
  if (lost.length) out.push(`Не перенесено: ${lost.map(([what, n]) => `${what} — ${n}`).join(', ')}.`);
  return out;
}

/** Незамкнений контур лазер не виріже: попередження стоїть окремо від приміток. */
function warning(gaps: Result['gaps']): HTMLElement {
  const box = el('div', 'alert');
  box.setAttribute('role', 'alert');
  const mm = gaps[0].mm.toLocaleString('uk-UA', { maximumFractionDigits: 3 });
  const size = gaps.length > 1 ? `Щілин: ${gaps.length.toLocaleString('uk-UA')}, найменша — ${mm} мм.` : `Щілина ${mm} мм.`;
  box.append(el('strong', '', 'Увага: контур не замкнено'), el('p', '', `${size} Місця обведено червоним на ескізі: натисніть на нього, щоб збільшити. Виправте в кресленні перед різанням.`));
  return box;
}

function show(job: Job, r: Result) {
  job.result = r;
  job.url = URL.createObjectURL(new Blob([r.dxf], { type: 'application/dxf' }));
  const row = job.row;
  row.className = r.gaps.length ? 'file gapped' : 'file';

  const sketch = el('button', 'sketch');
  sketch.type = 'button';
  sketch.setAttribute('aria-label', `Збільшити ескіз: ${job.file.name}`);
  const canvas = document.createElement('canvas');
  sketch.append(canvas);
  sketch.onclick = () => enlarge(job);
  row.querySelector('.sketch')!.replaceWith(sketch);

  const info = row.querySelector('.info')!;
  info.textContent = `${size(r.view, r.units)} · об’єктів: ${r.objects.toLocaleString('uk-UA')}`;
  for (const n of notes(r).reverse()) info.after(el('p', 'notes', n));

  const get = el('a', 'get', 'Завантажити DXF');
  get.href = job.url;
  get.download = job.name;
  get.setAttribute('aria-label', `Завантажити ${job.name}`);
  row.append(get);
  if (r.gaps.length) row.append(warning(r.gaps));
  draw(canvas, r);
}

function summary() {
  const done = jobs.filter((j) => j.result).length;
  const failed = jobs.filter((j) => j.failed).length;
  const left = jobs.length - done - failed;
  const gapped = jobs.filter((j) => j.result?.gaps.length).length;
  $('work').hidden = !jobs.length;
  $('state').classList.toggle('has-gaps', gapped > 0);
  document.body.classList.toggle('busy', jobs.length > 0);
  $('state').textContent = [`Перетворено: ${done} з ${jobs.length}`, failed ? `не вдалося: ${failed}` : '', gapped ? `з незамкненими контурами: ${gapped}` : ''].filter(Boolean).join(', ');
  // Один файл завантажують кнопкою на його картці.
  all.hidden = jobs.length < 2;
  all.disabled = left > 0 || !done;
}

// ---- Дії ----

all.onclick = async () => {
  all.disabled = true;
  const pack = await zip(jobs.filter((j) => j.result).map((j) => ({ name: j.name, data: j.result!.dxf })));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(pack);
  a.download = 'Креслення DXF.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  summary();
};

$('clear').onclick = () => {
  for (const j of jobs) if (j.url) URL.revokeObjectURL(j.url);
  jobs = [];
  list.replaceChildren();
  summary();
  $('pick').focus();
};

let shown: Job | null = null;
function enlarge(job: Job) {
  shown = job;
  $('big-name').textContent = job.file.name;
  dialog.showModal();
  draw($<HTMLCanvasElement>('big-canvas'), job.result!);
}
$('big-close').onclick = () => dialog.close();
dialog.onclick = (e) => {
  if (e.target === dialog) dialog.close();
};
addEventListener('resize', () => {
  if (dialog.open && shown?.result) draw($<HTMLCanvasElement>('big-canvas'), shown.result);
  for (const j of jobs) if (j.result) draw(j.row.querySelector('canvas')!, j.result);
});

const pick = $<HTMLInputElement>('pick');
pick.onchange = () => {
  add([...(pick.files ?? [])]);
  pick.value = '';
};

/** Файли з перетягнутого; з папок беруться лише креслення DWG. */
async function dropped(data: DataTransfer): Promise<File[]> {
  const entries = [...data.items].map((i) => i.webkitGetAsEntry()).filter((e) => e !== null);
  if (!entries.length) return [...data.files];
  const out: File[] = [];
  const open = (e: FileSystemFileEntry) => new Promise<File | null>((ok) => e.file(ok, () => ok(null)));
  const visit = async (e: FileSystemEntry, inside: boolean): Promise<void> => {
    if (e.isFile) {
      const f = !inside || /\.dwg$/i.test(e.name) ? await open(e as FileSystemFileEntry) : null;
      if (f) out.push(f);
      return;
    }
    const reader = (e as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((ok) => reader.readEntries(ok, () => ok([])));
      if (!part.length) break;
      for (const p of part) await visit(p, true);
    }
  };
  for (const e of entries) await visit(e, false);
  return out;
}

let depth = 0;
const over = (on: boolean) => document.body.classList.toggle('over', on);
addEventListener('dragenter', (e) => {
  e.preventDefault();
  depth++;
  over(true);
});
addEventListener('dragleave', () => {
  if (--depth <= 0) over(false);
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e: DragEvent) => {
  e.preventDefault();
  depth = 0;
  over(false);
  if (e.dataTransfer) add(await dropped(e.dataTransfer));
});
