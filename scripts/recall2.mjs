#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// recall2.mjs —— 新排序：W = 0.6m + 0.25s' + 0.15r
//
//   m  匹配分：查询拆成 facet，撞上候选的哪些块（人 1.2 / 话题 1.0 / 时间 0.8 / 情绪 0.5）
//               命中种类越多，m 再乘 (1 + 0.15 × (种类数-1))  ← A 类激活
//   s' 自身分：min(自身分 / 12, 1)，来自 state.json（慢变量，决定冷热）
//   r  关联分：B 类邻居的加成，只传一层，边际递减  r = 1 - exp(-0.6 × Σ)
//
// 与 old recall 的区别：
//   - old：按命中词数直接排
//   - new：命中词数只是 m 的一部分，还看素材活不活、有没有关联撑腰
//
// 用法：node recall2.mjs --query "抱着我躺下" --k 5 --root <目录>

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeIndex } from './encode.mjs';
import { queryFacets, splitFacets } from './facets.mjs';
import { loadDict } from './seg.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ROOT = arg('root', defaultDataRoot());
const QUERY = arg('query', '');
const K = Number(arg('k', 5));
const FULL = arg('full', '') === '1';
if (!QUERY) { console.error('要给 --query'); process.exit(2); }

const read = (f) => fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '';

// 0. 词典（有就用分词，没有就退化 2 字）
for (const f of ['dict-merged.txt', 'dict.txt']) {
  const fp = path.join(ROOT, f);
  if (fs.existsSync(fp)) { loadDict(fp); break; }
}

// 1. 索引
const idx = decodeIndex(read('facetindex.tsv'));
if (!idx.size) { console.error('没有 facetindex.tsv，先跑 mkfacets.mjs'); process.exit(2); }

// 2. 事件偏移（npos 可能是数组，也可能是 {offsets:[...]}）
let npos = [];
try {
  const raw = JSON.parse(read('npos.json') || '[]');
  if (Array.isArray(raw)) npos = raw;
  else {
    // 认键名太脆，直接找"第一个长度够大的数组"
    for (const k of ['list', 'offsets', 'npos', 'data', 'pos']) {
      if (Array.isArray(raw[k]))  { npos = raw[k]; break; }
    }
    if (!npos.length) {
      for (const v of Object.values(raw)) {
        if (Array.isArray(v))  { npos = v; break; }
      }
    }
  }
} catch { }

// 3. 自身分
let state = { items: {} };
try { state = JSON.parse(read('state.json') || '{}'); } catch { }
const selfScore = (n) => {
  const it = state.items && state.items[String(n)];
  if (!it) return null;
  return { s: it.s == null ? 12 : it.s, cold: !!it.cold };
};

// 4. B 类边（links.json 形如 {version, B:[...]}）
let links = {};
try { links = JSON.parse(read('links.json') || '{}'); } catch { }
const rawB = Array.isArray(links) ? links : (Array.isArray(links.B) ? links.B : []);
const bAdj = new Map();          // n → [[邻居, 强度], ...]
for (const e of rawB) {
  if (!e) continue;
  let a, b, w = 1;
  if (Array.isArray(e)) { [a, b, w] = e; }
  else {
    a = e.a ?? e[0] ?? e.from ?? e.i;
    b = e.b ?? e[1] ?? e.to ?? e.j;
    w = e.w ?? e[2] ?? e.weight ?? 1;
  }
  if (a == null || b == null) continue;
  if (!bAdj.has(a)) bAdj.set(a, []);
  if (!bAdj.has(b)) bAdj.set(b, []);
  bAdj.get(a).push([b, w]);
  bAdj.get(b).push([a, w]);
}
const bNeighbors = (n) => bAdj.get(n) || [];

// 5. 查询 → 候选
const KIND_W = { who: 1.2, topic: 1.0, time: 0.8, mood: 0.5, action: 1.0 };
const qf = queryFacets(QUERY);
if (!qf.length) { console.log('查询里没有可用的块'); process.exit(0); }

const hit = new Map();     // n → Map(kind, count)
for (const [k, v] of qf) {
  const ids = idx.get(k + ':' + v);
  if (!ids) continue;
  for (const n of ids) {
    if (!hit.has(n)) hit.set(n, new Map());
    const m2 = hit.get(n);
    if (!m2.has(k)) m2.set(k, new Set());
    m2.get(k).add(v);
  }
}

// 6. 现拆：只用命中的事件
const evFile = path.join(ROOT, 'events.jsonl');
const fd = fs.openSync(evFile, 'r');
function eventAt(n) {
  const off = npos[n - 1];
  if (typeof off !== 'number') return null;
  const buf = Buffer.alloc(65536);
  const got = fs.readSync(fd, buf, 0, buf.length, off);
  const line = buf.slice(0, got).toString('utf8').split('\n')[0];
  try { return JSON.parse(line); } catch { return null; }
}

const rows = [];
for (const [n, kinds] of hit) {
  const ev = eventAt(n);
  if (!ev) continue;

  // m：命中的块按种类加权
  // 长词加成：命中「温度计」「饥饿艺术家」这种具体名词，比命中「的」「一个」值钱
  const wOf = (k, v) => (KIND_W[k] || 0.5) * (v && v.length >= 3 ? (1 + 0.3 * (v.length - 2)) : 1);
  let mRaw = 0;
  for (const [k, vals] of kinds) {
    for (const v of [...vals].slice(0, 3)) mRaw += wOf(k, v);
  }
  // A 类激活：命中种类越多，越说明这条事件的几块都被说到了
  const kindCount = kinds.size;
  mRaw *= (1 + 0.15 * (kindCount - 1));
  // 归一化：拿"查询全部块都命中"当满分
  const mMax = qf.reduce((a, [k, v]) => a + wOf(k, v), 0) || 1;
  let m = Math.min(mRaw / mMax, 1);
  // 拆一次，后面都用这一份
  const facets = splitFacets(ev);
  const nFacets = facets.length;
  // 长度惩罚：一段几千字的"报告"什么都沾一点，不该每次排前面
  // （正常一条话约 10~40 块；超过 60 块开始压）
  if (nFacets > 60) m /= (1 + Math.log10(nFacets / 60));
  // 门槛：查询有 >=2 个词时，只擦到 1 个的不许冒头
  // （没有分词器时，2 字切词必然产生「着我」「我躺」这类跨词碎片）
  let hitWords = 0;
  for (const vals of kinds.values()) hitWords += vals.size;
  if (qf.length >= 2 && hitWords === 1 && mRaw <= 1.3) m *= 0.4;

  // s'
  const ss = selfScore(n);
  const sPrime = ss ? Math.min(ss.s / 12, 1) : 1;

  // r：B 类邻居里，也在这次候选里的那些
  //   关键：邻居的贡献要乘它自己匹配得多强（只被擦一下的不值钱）
  //   最多取最强的 3 个邻居，强度按 w/280 归一
  const cands = [];
  for (const [nb, w] of bNeighbors(n)) {
    const h = hit.get(nb);
    if (!h) continue;
    cands.push([nb, Number(w) || 1, h]);
  }
  cands.sort((a, b) => (b[1] * b[2].size) - (a[1] * a[2].size));
  let rSum = 0;
  for (const [nb, w, h] of cands.slice(0, 3)) {
    // 邻居自己的匹配度（用同样口径粗算）
    let nm = 0;
    for (const [k, vals] of h) {
      for (const v of [...vals].slice(0, 3)) nm += wOf(k, v);
    }
    nm = Math.min(nm / mMax, 1);
    rSum += 0.4 * Math.min(w / 280, 1) * nm;
  }
  const r = Math.min(rSum, 1);

  const W = 0.6 * m + 0.25 * sPrime + 0.15 * r;
  rows.push({ n, ev, m, sPrime, r, W, kinds: [...kinds.keys()], cold: ss ? ss.cold : null, facets });
}
fs.closeSync(fd);

// 排序：权重高的在前；打平时要更早的那条
// （同一句话会在多个会话文件里重复，原话总在引用之前）
rows.sort((a, b) => (b.W - a.W) || (a.n - b.n));
const top = rows.slice(0, K);

console.log('查「' + QUERY + '」→ 候选 ' + rows.length + ' 条（拆出 ' +
  qf.map(([k, v]) => k + ':' + v).join(' ') + '）\n');
for (const x of top) {
  console.log(`[W=${x.W.toFixed(3)}] m=${x.m.toFixed(2)} s'=${x.sPrime.toFixed(2)} r=${x.r.toFixed(2)}` +
    (x.cold ? ' ❄冷' : '') + `  #${x.n} ${x.ev.at.slice(0, 16)} ${x.ev.who}`);
  console.log('  ' + String(x.ev.text).replace(/\n/g, ' ').slice(0, 150));
  console.log('  块(' + x.facets.length + '): ' + x.facets.slice(0, 8).map(([k, v]) => k + '=' + v).join(' '));
  console.log('');
}
