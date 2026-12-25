// Архів ZIP зі стисненням, яке є в самому браузері.

export interface Entry {
  name: string;
  data: Uint8Array<ArrayBuffer>;
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return c;
});
function checksum(d: Uint8Array): number {
  let c = ~0;
  for (const b of d) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

async function deflate(d: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const packed = new Blob([d]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}

function fields(...list: [size: 2 | 4, value: number][]): Uint8Array<ArrayBuffer> {
  const out = new DataView(new ArrayBuffer(list.reduce((n, f) => n + f[0], 0)));
  let at = 0;
  for (const [size, value] of list) {
    if (size === 2) out.setUint16(at, value, true);
    else out.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(out.buffer);
}

export async function zip(entries: Entry[], now = new Date()): Promise<Blob> {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const UTF8 = 0x0800;
  const body: Uint8Array<ArrayBuffer>[] = [];
  const index: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  let indexSize = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const data = await deflate(e.data);
    const common: [2 | 4, number][] = [
      [2, 20],
      [2, UTF8],
      [2, 8],
      [2, time],
      [2, date],
      [4, checksum(e.data)],
      [4, data.length],
      [4, e.data.length],
      [2, name.length],
      [2, 0],
    ];
    const head = fields([4, 0x04034b50], ...common);
    const row = fields([4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]);
    body.push(head, name, data);
    index.push(row, name);
    offset += head.length + name.length + data.length;
    indexSize += row.length + name.length;
  }
  const end = fields([4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, indexSize], [4, offset], [2, 0]);
  return new Blob([...body, ...index, end], { type: 'application/zip' });
}
