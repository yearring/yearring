// extract.mjs —— 从会话文件抽"话"，输出成 lab2 能吃的 jsonl
//
// 抽什么：user/message 和 assistant/message 里的 type==='text'
// 不抽什么：reasoning（思考）、tool-call（工具）、tool/result、系统提示、注入块
//
// 用法：
//   node extract.mjs <会话.v4.jsonl.zstd> [--out 输出.jsonl] [--who-user 主人] [--who-ai 小雅]

import fs from 'node:fs';
import path from 'node:path';
import { decompressFrames } from './frames.mjs';

function arg(k, d) {
  const i = process.argv.indexOf('--' + k);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
}

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('用法：node extract.mjs <会话.v4.jsonl.zstd> [--out x.jsonl]');
  process.exit(2);
}

const WHO_USER = arg('who-user', '主人');
const WHO_AI = arg('who-ai', '小雅');
const OUT = arg('out', file.replace(/\.jsonl\.zstd$/, '') + '.extracted.jsonl');

// ── 噪音判定：这些不是"话" ──────────────────────────────
const NOISE_STARTS = [
  '<system-reminder',
  '<available_skills>',
  '<hindsight',
  'Instructions from:',
  'This is an automatically generated checkpoint',
  'Tokens prefixed with @ are paths',
  '<!--',
];

function looksLikeNoise(text) {
  const t = text.trimStart();
  if (t.length < 2) return true;
  for (const m of NOISE_STARTS) if (t.startsWith(m)) return true;
  if (t.startsWith('<') && t.length > 200) return true;   // 长 XML 块基本是注入
  return false;
}

// user 的正文在 data.content；assistant 的在 data.message.content
function contentOf(o) {
  if (o.type === 'user/message') return o?.data?.content;
  return o?.data?.message?.content;
}

function textOf(o) {
  const c = contentOf(o);
  if (!Array.isArray(c)) return '';
  return c.filter((x) => x && x.type === 'text' && typeof x.text === 'string')
    .map((x) => x.text)
    .join('\n')
    .trim();
}

function main() {
  console.log('读：' + path.basename(file));
  const r = decompressFrames(file);
  console.log(`帧 ${r.frames}，解压 ${(r.buf.length / 1048576).toFixed(1)} MB`);

  const lines = r.buf.toString('utf8').split('\n').filter(Boolean);
  const out = [];
  let skipNoise = 0, skipEmpty = 0, userN = 0, aiN = 0;

  for (const l of lines) {
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    if (o.type !== 'user/message' && o.type !== 'assistant/message') continue;

    const text = textOf(o);
    if (!text) { skipEmpty++; continue; }
    if (looksLikeNoise(text)) { skipNoise++; continue; }

    const who = o.type === 'user/message' ? WHO_USER : WHO_AI;
    out.push({ who, at: new Date(o.time || Date.now()).toISOString(), text, seq: o.seq });
    if (who === WHO_USER) userN++; else aiN++;
  }

  fs.writeFileSync(OUT, out.map((x) => JSON.stringify(x)).join('\n') + '\n');

  const outBytes = fs.statSync(OUT).size;
  const srcBytes = fs.statSync(file).size;
  const chars = out.reduce((s, x) => s + x.text.length, 0);

  console.log('');
  console.log('抽出来：' + out.length + ' 条（主人 ' + userN + ' / 小雅 ' + aiN + '）');
  console.log('滤掉：噪音块 ' + skipNoise + '，无正文 ' + skipEmpty);
  console.log('字数合计：' + chars.toLocaleString());
  console.log('输出：' + OUT + '（' + (outBytes / 1024).toFixed(1) + ' KB）');
  console.log('原始会话：' + (srcBytes / 1048576).toFixed(1) + ' MB');
  console.log('只占原来的 ' + ((outBytes / srcBytes) * 100).toFixed(2) + '%');
}

main();
