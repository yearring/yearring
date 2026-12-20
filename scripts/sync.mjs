#!/usr/bin/env node
// sync.mjs —— 增量抽取：从会话文件把"话"和"动作"抽出来，喂给 lab2
//
// 增量靠两样记在 offsets.json：
//   byteOffset —— 上次读到压缩文件的第几个字节（下次从这儿继续）
//   lastSeq    —— 上次处理到的事件序号（防重复）
//
// 抽什么：
//   话   —— user/message 和 assistant/message 里的 type==='text'
//   动作 —— assistant 里的 tool-call（只记"做了什么"，不记参数全文、不记输出）
//
// 用法：
//   node sync.mjs --session <会话.v4.jsonl.zstd> [--root <data目录>] [--dry]

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadNames } from './names.mjs';

const NODE = process.execPath;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const LAB = path.join(HERE, 'lab2.mjs');
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

function arg(k, d) { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; }

const SESSION = arg('session');
const ROOT = arg('root', path.join(HERE, 'data'));
const NAMES = loadNames(ROOT);
const DRY = process.argv.includes('--dry');

if (!SESSION || !fs.existsSync(SESSION)) {
  console.error('用法：node sync.mjs --session <会话.v4.jsonl.zstd> [--root dir] [--dry]');
  process.exit(2);
}

const OFFS = path.join(ROOT, 'offsets.json');
const loadOffsets = () => { try { return JSON.parse(fs.readFileSync(OFFS, 'utf8')); } catch { return {}; } };

// ── 从某个字节开始，按帧切开解压 ────────────────────────
function decompressFrom(file, startByte) {
  const raw = fs.readFileSync(file);
  let start = startByte || 0;
  // 对齐到帧头
  if (start > 0) {
    const k = raw.indexOf(MAGIC, start);
    if (k < 0) return { buf: Buffer.alloc(0), endByte: raw.length, frames: 0 };
    start = k;
  }
  const chunks = [];
  let p = start;
  let frames = 0;
  while (p < raw.length) {
    const next = raw.indexOf(MAGIC, p + 4);
    const end = next < 0 ? raw.length : next;
    try {
      chunks.push(zlib.zstdDecompressSync(raw.subarray(p, end)));
      frames++;
      p = end;
    } catch {
      // 尾部可能还没写完，停在这里，下次再来
      break;
    }
  }
  return { buf: Buffer.concat(chunks), endByte: p, frames };
}

// ── 噪音 ────────────────────────────────────────────────
const NOISE = ['<system-reminder', '<available_skills>', '<hindsight', 'Instructions from:',
  'This is an automatically generated checkpoint', 'Tokens prefixed with @ are paths', '<!--'];
const isNoise = (t) => {
  const s = t.trimStart();
  return s.length < 2 || NOISE.some((m) => s.startsWith(m)) || (s.startsWith('<') && s.length > 200);
};

function contentOf(o) {
  return o.type === 'user/message' ? o?.data?.content : o?.data?.message?.content;
}

// 把 tool-call 写成一行"动作"
//   2026-11-24 加：带上结果（成 / 失败：卡在哪）
//   为什么要带：只记"用了什么"，以后浮出来对"这个怎么办"毫无用处。
//   有用的是"这个症状 → 上次怎么解的"。
// ── 判断"这次工具调用到底成没成"（2026-11-25 加）
//
// ⚠️ 发现的问题：`res.isError` 是"工具调用本身有没有抛错"，
//    **不是**"命令有没有失败"。
//    实测：跑一条路径不存在的命令，pwsh 工具**成功地**返回了一个"命令失败"的结果
//    → isError=false → 记成「→ 成」。
//    查过库：227 条带结果的，225 条「成」，**0 条「失败」**——这个功能从来没工作过。
//
// 修法：isError 之外，再从结果文本里认失败特征。
// **取保守策略**：只认最明确的几种，宁可不认，不可误认。
//   （误判成"失败"比漏判更糟——那会让"以前哪儿坑过"浮出一堆假坑）
function looksFailed(txt) {
  const t = String(txt || '');
  // ① 最可靠：DSH 的命令失败标记（成功时是 [exit code: 0]，那种不算）
  const m = t.match(/\[exit code:\s*(-?\d+)\]/);
  if (m && Number(m[1]) !== 0) return 'exit ' + m[1];
  // ② 明确的工具级失败（这几条基本不会在成功输出里出现）
  const pats = [
    /old_string was not found/,
    /\[sandbox: file access denied/,
    /\[BACKEND_BLOCKED_BY_AV\]/,
    /\[TARGET_OCCLUDED\]/,
    /\[STALE_REF\]/,
    /BACKEND_BLOCKED_BY_AV/,
    /Traceback \(most recent call last\)/,
    /getaddrinfo ENOTFOUND/,
    /Cannot find path/,
    /is not recognized as a name of a cmdlet/,
  ];
  const head = t.slice(0, 800);
  for (const pat of pats) {
    const mm = head.match(pat);
    if (mm) return mm[0].slice(0, 40);
  }
  return null;
}

function actionOf(block, res) {
  if (!block || block.type !== 'tool-call') return '';
  const name = block.name || '?';
  let brief = '';
  try {
    const a = JSON.parse(block.arguments || '{}');
    brief = a.description || a.path || a.query || a.file || a.command || ''
      || (Array.isArray(a.files) ? a.files.join('、') : '')
      || a.pattern || a.target || a.text || '';
  } catch { /* 参数坏了就只记工具名 */ }
  brief = String(brief).replace(/\s+/g, ' ').slice(0, 60);
  let line = brief ? `［动作］用了 ${name}：${brief}` : `［动作］用了 ${name}`;
  if (res) {
    const failMark = res.isError ? 'isError' : looksFailed(res.text);
    if (failMark) {
      // 取失败标记附近的文字，比取开头准（开头常常是无关的日志）
      const all = String(res.text || '').replace(/\s+/g, ' ').trim();
      let why = '';
      if (failMark !== 'isError') {
        const i = all.indexOf(failMark);
        if (i >= 0) why = all.slice(Math.max(0, i - 20), i + 50);
      }
      if (!why) why = all.slice(0, 60);
      line += why ? ` → 失败：${why}` : ' → 失败';
    } else {
      line += ' → 成';
    }
  }
  return line;
}

function main() {
  const offsets = loadOffsets();
  const key = path.basename(path.dirname(SESSION)) + '/' + path.basename(SESSION);
  const prev = offsets[key] || { byteOffset: 0, lastSeq: 0 };

  const size = fs.statSync(SESSION).size;
  console.log(`会话 ${path.basename(path.dirname(SESSION))}  ${(size / 1048576).toFixed(1)} MB`);
  console.log(`上次读到字节 ${prev.byteOffset}，事件 ${prev.lastSeq}`);

  const r = decompressFrom(SESSION, prev.byteOffset);
  console.log(`本次新解压 ${r.frames} 帧，${(r.buf.length / 1048576).toFixed(2)} MB`);

  if (!r.buf.length) {
    console.log('没有新内容。');
    return;
  }

  const lines = r.buf.toString('utf8').split('\n').filter(Boolean);

  // 先扫一遍：把 tool/result 按 toolCallId 收好（结果总是排在调用后面，
  //   一遍扫到调用时还不知道结果，所以要先单独过一遍）
  const resultMap = new Map();
  for (const l of lines) {
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    if (o.type !== 'tool/result') continue;
    const m = o.data && o.data.message;
    if (!m || !m.toolCallId) continue;
    const txt = Array.isArray(m.content)
      ? m.content.map((x) => (x && x.text) || '').join(' ').trim()
      : '';
    resultMap.set(m.toolCallId, { isError: !!m.isError, text: txt });
  }

  const recs = [];
  let skipped = 0, maxSeq = prev.lastSeq;

  for (const l of lines) {
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    if (typeof o.seq === 'number') {
      if (o.seq <= prev.lastSeq) { skipped++; continue; }
      if (o.seq > maxSeq) maxSeq = o.seq;
    }
    if (o.type !== 'user/message' && o.type !== 'assistant/message') continue;

    const at = new Date(o.time || Date.now()).toISOString();
    const c = contentOf(o);
    if (!Array.isArray(c)) continue;

    // 话
    const text = c.filter((x) => x && x.type === 'text' && typeof x.text === 'string')
      .map((x) => x.text).join('\n').trim();
    if (text && !isNoise(text)) {
      recs.push({ who: o.type === 'user/message' ? NAMES.user : NAMES.assistant, role: o.type === 'user/message' ? 'user' : 'assistant', at, text });
    }
    // 动作（只在我这边）
    if (o.type === 'assistant/message') {
      for (const b of c) {
        const act = actionOf(b, b && b.id ? resultMap.get(b.id) : null);
        if (act) recs.push({ who: '动作', role: 'action', at, text: act });
      }
    }
  }

  console.log(`抽到 ${recs.length} 条（跳过旧事件 ${skipped}）`);
  if (!recs.length) {
    offsets[key] = { byteOffset: r.endByte, lastSeq: maxSeq };
    if (!DRY) fs.writeFileSync(OFFS, JSON.stringify(offsets, null, 1));
    return;
  }

  if (DRY) {
    console.log('（dry：不写入）');
    for (const x of recs.slice(0, 5)) console.log('  ' + x.who + '｜' + x.text.slice(0, 50));
    return;
  }

  const tmp = path.join(os.tmpdir(), 'sync-' + Date.now() + '.jsonl');
  fs.writeFileSync(tmp, recs.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const out = execFileSync(NODE, [LAB, 'ingest', '--file', tmp, '--session', 'sync', '--root', ROOT],
    { encoding: 'utf8', windowsHide: true });
  console.log(out.trim());
  fs.unlinkSync(tmp);

  offsets[key] = { byteOffset: r.endByte, lastSeq: maxSeq };
  fs.writeFileSync(OFFS, JSON.stringify(offsets, null, 1));
  console.log(`记下进度：字节 ${r.endByte}，事件 ${maxSeq}`);
}

main();
