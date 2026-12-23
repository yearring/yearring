// frames.mjs —— 按 zstd 魔数把多帧文件切开，逐帧解压
// zstd 帧头固定是 28 B5 2F FD
import fs from 'node:fs';
import zlib from 'node:zlib';
if (typeof zlib.zstdDecompressSync !== 'function') throw new Error('当前 Node 没有 zlib.zstdDecompressSync：年轮需要 Node 22.15 或 23.8 起（推荐 Node 24）。请升级 Node 后再运行。');

export function decompressFrames(file) {
  const raw = fs.readFileSync(file);
  const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

  const offsets = [];
  let i = 0;
  while (true) {
    const k = raw.indexOf(MAGIC, i);
    if (k < 0) break;
    offsets.push(k);
    i = k + 4;
  }

  const chunks = [];
  let ok = 0, bad = 0;
  for (let n = 0; n < offsets.length; n++) {
    const s = offsets[n];
    const e = n + 1 < offsets.length ? offsets[n + 1] : raw.length;
    const slice = raw.subarray(s, e);
    try {
      chunks.push(zlib.zstdDecompressSync(slice));
      ok++;
    } catch {
      bad++;
    }
  }
  return { buf: Buffer.concat(chunks), frames: offsets.length, ok, bad };
}

if (process.argv[1] && process.argv[1].endsWith('frames.mjs')) {
  const f = process.argv[2];
  const r = decompressFrames(f);
  console.log(`帧数 ${r.frames}（成功 ${r.ok}，失败 ${r.bad}）`);
  console.log('总解压 ' + (r.buf.length / 1048576).toFixed(2) + ' MB');

  const lines = r.buf.toString('utf8').split('\n').filter(Boolean);
  console.log('行数 ' + lines.length);

  const keys = new Map();
  const samples = [];
  for (const l of lines) {
    try {
      const o = JSON.parse(l);
      const k = o.type || Object.keys(o).slice(0, 4).join(',');
      keys.set(k, (keys.get(k) || 0) + 1);
      if (samples.length < 6000) samples.push(o);
    } catch { }
  }
  console.log('\ntype 分布：');
  for (const [k, n] of [...keys].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
    console.log('  ' + String(n).padStart(5) + ' × ' + k);
  }

  // 找一条 message 类的看看结构
  const msg = samples.find((o) => o.type === 'message' || o.role || o.text || o.content);
  if (msg) {
    console.log('\n一条"像话"的：');
    console.log(JSON.stringify(msg).slice(0, 800));
  }
}
