#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// findwords.mjs —— 从我们自己的语料里发现"词"
//
// 为什么不能只看频次：碎片「着我」DF=43 比真词「抱着」DF=17 还高。
//
// 两个判据（新词发现的标准做法）：
//   凝固度 PMI = log( P(ab) / (P(a)·P(b)) )
//      两个字老绑在一起才是词
//   自由度（左右邻字熵）
//      词的左右能接的字很杂；碎片只能接少数几个
//      例：「抱着」右边能接 你/我/他/书/头/睡…；「着我」左边几乎只有 抱/看/等
//
// 用法：node findwords.mjs --root <目录> [--min-count 3] [--min-pmi 3] [--min-entropy 0.8]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ROOT = arg('root', defaultDataRoot());
const MIN_COUNT = Number(arg('min-count', 3));
const MIN_PMI = Number(arg('min-pmi', 3));
const MIN_ENT = Number(arg('min-entropy', 0.8));

const uni = new Map();        // 单字 → 次数
const bi = new Map();         // 2 字 → 次数
const left = new Map();       // 2 字 → Map(左邻字 → 次数)
const right = new Map();      // 2 字 → Map(右邻字 → 次数)
let totalUni = 0;

const evPath = path.join(ROOT, 'events.jsonl');
if (!fs.existsSync(evPath)) { console.error('没有 events.jsonl'); process.exit(2); }

const bump = (m, k, d) => m.set(k, (m.get(k) || 0) + d);
const bumpNested = (m, k, ch) => {
  if (!m.has(k)) m.set(k, new Map());
  const n = m.get(k);
  n.set(ch, (n.get(ch) || 0) + 1);
};

let lines = 0;
for (const line of fs.readFileSync(evPath, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  let ev; try { ev = JSON.parse(line); } catch { continue; }
  lines++;
  // 只处理中文连续段（不跨标点、不跨英文）
  for (const seg of String(ev.text || '').match(/[\u4e00-\u9fa5]+/g) || []) {
    for (let i = 0; i < seg.length; i++) { bump(uni, seg[i], 1); totalUni++; }
    for (let i = 0; i < seg.length - 1; i++) {
      const w = seg.slice(i, i + 2);
      bump(bi, w, 1);
      const L = i > 0 ? seg[i - 1] : '^';            // ^ = 词头/边界
      const R = i + 2 < seg.length ? seg[i + 2] : '$';
      bumpNested(left, w, L);
      bumpNested(right, w, R);
    }
  }
}

// 左右邻熵
function entropy(m) {
  if (!m || m.size === 0) return 0;
  let tot = 0;
  for (const v of m.values()) tot += v;
  let h = 0;
  for (const v of m.values()) { const p = v / tot; h -= p * Math.log2(p); }
  return h;
}

const found = [];
for (const [w, c] of bi) {
  if (c < MIN_COUNT) continue;
  const a = w[0], b = w[1];
  const ca = uni.get(a) || 1, cb = uni.get(b) || 1;
  if (ca < 2 || cb < 2) continue;
  const pmi = Math.log2((c / (totalUni - 1)) / ((ca / totalUni) * (cb / totalUni)));
  if (!Number.isFinite(pmi) || pmi < MIN_PMI) continue;
  const hL = entropy(left.get(w));
  const hR = entropy(right.get(w));
  const ent = Math.min(hL, hR);
  if (ent < MIN_ENT) continue;
  found.push({ w, c, pmi, hL, hR, ent });
}

found.sort((x, y) => (y.c * y.ent) - (x.c * x.ent));

const outFile = path.join(ROOT, 'found-words.txt');
fs.writeFileSync(outFile, found.map((f) => f.w + ' ' + f.c).join('\n') + '\n');

console.log('扫了事件      ' + lines + ' 条');
console.log('2 字组合      ' + bi.size + ' 个');
console.log('判为词        ' + found.length + ' 个  → ' + outFile);
console.log('（阈值: 次数>=' + MIN_COUNT + ' 凝固度>=' + MIN_PMI + ' 自由度>=' + MIN_ENT + '）');
console.log('\n检出率最高的 20 个（次数 × 自由度）:');
for (const f of found.slice(0, 20)) {
  console.log('  ' + f.w.padEnd(4) + ' 次数 ' + String(f.c).padStart(5) +
    '  凝固 ' + f.pmi.toFixed(1).padStart(5) + '  左熵 ' + f.hL.toFixed(2) + '  右熵 ' + f.hR.toFixed(2));
}
