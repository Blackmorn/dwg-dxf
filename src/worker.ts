// Перетворення йде в окремому потоці: сторінка не завмирає, а зіпсований файл не ламає її.

import { convert, ConvertError, type Failure, type Result } from './convert.ts';

export type Reply = { id: number; ok: Result } | { id: number; fail: Failure };

addEventListener('message', async (e: MessageEvent<{ id: number; bytes: ArrayBuffer }>) => {
  const { id, bytes } = e.data;
  try {
    const ok = await convert(new Uint8Array(bytes));
    const move = [ok.dxf.buffer, ...ok.sketch.map((s) => s.xy.buffer)];
    postMessage({ id, ok } satisfies Reply, { transfer: move });
  } catch (err) {
    if (!(err instanceof ConvertError)) console.error(err);
    postMessage({ id, fail: err instanceof ConvertError ? err.reason : 'unreadable' } satisfies Reply);
  }
});
