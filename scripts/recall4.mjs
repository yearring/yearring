#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// recall4.mjs —— 字面 + 向量，两条路融合（试验版）
//
// 为什么要两条路：
//   字面路救"精确"（人名、原话里的词），但会被"字面重叠的假朋友"骗
//       —— 问「把崩了的小雅找回来」，它把「第一次打招呼」排第一
//   向量路救"意思"（睡不着 ↔ 没合眼），但也认字面重叠
//   合起来：各排一次，用 RRF 融合
//
// RRF（倒数排名融合）：score = 1/(k+rank_lit) + 1/(k+rank_vec)
//   好处是不用调权重——两条路各自排好，只看名次
//
// 用法：node recall4.mjs --query "..." --k 5 --root <data> [--vec-top 300]

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decodeIndex } from './encode.mjs';
import { queryFacets, splitFacets } from './facets.mjs';
import { loadDict, inDict } from './seg.mjs';
import { technessOf, isWorkQuery } from './techness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ROOT = arg('root', defaultDataRoot());
const QUERY = arg('query', '');
const K = Number(arg('k', 5));
const VEC_TOP = Number(arg('vec-top', 300));
const LIT_TOP = Number(arg('lit-top', 120));
const RRF_K = Number(arg('rrf', 60));
const PY = arg('python', '');
const TECH = arg('techness', 'narrow');        // none | wide | narrow
const TECH_PEN = Number(arg('tech-pen', 0.15)); // 技术记录乘多少
const WQ = arg('workquery', 'plus');           // base | plus
if (!QUERY) { console.error('要给 --query'); process.exit(2); }

const read = (f) => fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '';

for (const f of ['dict-merged.txt', 'dict.txt']) {
  const fp = path.join(ROOT, f);
  if (fs.existsSync(fp)) { loadDict(fp); break; }
}

// ── 事件读取（带偏移，只读命中的那几条）
let npos = [];
try {
  const raw = JSON.parse(read('npos.json') || '[]');
  if (Array.isArray(raw)) npos = raw;
  else {
    for (const k of ['list', 'offsets', 'npos', 'data', 'pos']) {
      if (Array.isArray(raw[k]))  { npos = raw[k]; break; }
    }
    if (!npos.length) for (const v of Object.values(raw)) if (Array.isArray(v))  { npos = v; break; }
  }
} catch { }
const fd = fs.openSync(path.join(ROOT, 'events.jsonl'), 'r');
const evCache = new Map();
const penCache = new Map();
const workQuery = isWorkQuery(QUERY, WQ);
function penOf(n) {
  if (TECH === 'none' || workQuery) return 1;
  if (penCache.has(n)) return penCache.get(n);
  const ev = eventAt(n);
  const t = ev ? technessOf(ev, TECH).techness : 0;
  const pen = t > 0.6 ? TECH_PEN : 1;
  penCache.set(n, pen);
  return pen;
}
function eventAt(n) {
  if (evCache.has(n)) return evCache.get(n);
  const off = npos[n - 1];
  let ev = null;
  if (typeof off === 'number') {
    const buf = Buffer.alloc(262144);
    const got = fs.readSync(fd, buf, 0, buf.length, off);
    const line = buf.slice(0, got).toString('utf8').split('\n')[0];
    try { ev = JSON.parse(line); } catch { }
  }
  evCache.set(n, ev);
  return ev;
}

// ── ① 字面路
const idx = decodeIndex(read('facetindex.tsv'));
const KIND_W = { who: 1.2, topic: 1.0, time: 0.8, mood: 0.5, action: 1.0 };
const N = npos.length || 1;
const idfMax = Math.log2(1 + N);
const idfOf = (key) => {
  const ids = idx.get(key);
  const df = ids ? ids.length : N;
  return Math.pow(Math.log2(1 + N / Math.max(1, df)) / idfMax, 0.5);
};
const wOf = (k, v, fan) => {
  const base = KIND_W[k] || 0.5;
  const long = v && v.length >= 3 ? (1 + 0.3 * (v.length - 2)) : 1;
  const dictOk = (k !== 'topic' || inDict(v)) ? 1 : 0.3;
  return base * long * dictOk * (fan == null ? 1 : fan);
};

const qf = queryFacets(QUERY);
const hit = new Map();
for (const [k, v] of qf) {
  const key = k + ':' + v;
  const ids = idx.get(key);
  if (!ids) continue;
  const fan = idfOf(key);
  for (const n of ids) {
    if (!hit.has(n)) hit.set(n, new Map());
    const m2 = hit.get(n);
    if (!m2.has(k)) m2.set(k, new Set());
    m2.get(k).add(v);
    if (!m2.__fan) m2.__fan = new Map();
    m2.__fan.set(key, fan);
  }
}
let mMax = 0;
for (const [k, v] of qf) mMax += wOf(k, v, idfOf(k + ':' + v));
mMax = mMax || 1;

const lit = [];
for (const [n, kinds] of hit) {
  const fan = kinds.__fan || new Map();
  let mRaw = 0, hitWords = 0;
  for (const [k, vals] of kinds) {
    if (k === '__fan') continue;
    for (const v of [...vals].slice(0, 3)) { mRaw += wOf(k, v, fan.get(k + ':' + v)); hitWords++; }
  }
  const kindCount = [...kinds.keys()].filter((x) => x !== '__fan').length;
  mRaw *= (1 + 0.15 * Math.max(0, kindCount - 1));
  let m = Math.min(mRaw / mMax, 1);
  // 长度惩罚：几千字的"报告"什么词都沾一点，不该当高匹配
  const ev0 = eventAt(n);
  if (ev0) {
    const nf = splitFacets(ev0).length;
    if (nf > 60) m /= (1 + Math.log10(nf / 60));
  }
  lit.push({ n, m: m * penOf(n), hitWords });
}
lit.sort((a, b) => b.m - a.m || a.n - b.n);
const litTop = lit.slice(0, LIT_TOP);

// ── ② 向量路
let vecTop = [];
let vecInfo = null;
try {
  const out = execFileSync(PY || 'python', [path.join(HERE, 'vecsearch.py'), '--root', ROOT,
    '--query', QUERY, '--top', String(VEC_TOP)], { encoding: 'utf8', timeout: 120000 });
  const j = JSON.parse(out);
  vecTop = (j.hits || []).map((h) => ({ n: h.n, cos: h.cos * penOf(h.n) }))
    .sort((a, b) => b.cos - a.cos);
  vecInfo = { took: j.took_ms, model: j.model };
} catch (e) {
  console.error('（向量路失败：' + String(e.message).slice(0, 80) + '）');
}

// ── ③ RRF 融合
const fused = new Map();
const W_LIT = Number(arg('w-lit', 0.35));
const W_VEC = Number(arg('w-vec', 0.65));
const bump = (n, rank, which, w) => {
  if (!fused.has(n)) fused.set(n, { n, lit: null, vec: null, score: 0 });
  const x = fused.get(n);
  x[which] = rank;
  x.score += w / (RRF_K + rank);
};
litTop.forEach((x, i) => bump(x.n, i + 1, 'lit', W_LIT));
vecTop.forEach((x, i) => bump(x.n, i + 1, 'vec', W_VEC));

const rows = [...fused.values()].sort((a, b) => b.score - a.score);

// ── ④ 去重（同一句话被抽进多个会话副本）
const norm = (t) => String(t).replace(/\s+/g, ' ').trim().slice(0, 200);
const seen = new Set();
const deduped = [];
for (const x of rows) {
  const ev = eventAt(x.n);
  if (!ev) continue;
  const key = norm(ev.text);
  if (seen.has(key)) continue;
  seen.add(key);
  deduped.push({ ...x, ev });
}
fs.closeSync(fd);

// ── ⑤ 输出
const cosOf = new Map(vecTop.map((h) => [h.n, h.cos]));
console.log('查「' + QUERY + '」');
console.log('  字面候选 ' + lit.length + '（取前 ' + litTop.length + '）  向量候选 ' + vecTop.length +
  (vecInfo ? '（' + vecInfo.took + 'ms, ' + vecInfo.model + '）' : '（没跑成）'));
console.log('  块：' + qf.map(([k, v]) => k + ':' + v + '(' + idfOf(k + ':' + v).toFixed(2) +
  (k === 'topic' && !inDict(v) ? '·碎片' : '') + ')').join(' ') + '\n');

for (const x of deduped.slice(0, K)) {
  const cos = cosOf.has(x.n) ? cosOf.get(x.n).toFixed(3) : '  -  ';
  const pressed = penOf(x.n) < 1 ? ' 🔇技术记录' : '';
  console.log('[RRF=' + x.score.toFixed(4) + '] 字面第' + (x.lit || '-') + ' 向量第' + (x.vec || '-') +
    ' cos=' + cos + '  #' + x.n + ' ' + x.ev.at.slice(0, 16) + ' ' + x.ev.who + pressed);
  console.log('  ' + String(x.ev.text).replace(/\n/g, ' ').slice(0, 150));
  console.log('');
}
