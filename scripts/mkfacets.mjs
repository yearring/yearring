#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// mkfacets.mjs —— 把每条事件拆成几块（facet），但只留索引，不留块本身
//
// 拆的种类：
//   who     说话人 + 正文里出现的「主人」「小雅」
//   time    日期(YYYY-MM-DD) + 时间词（今晚/昨天/上周…）
//   topic   2 字词（去掉停用词、纯数字）
//   mood    情绪词表
//   action  动作类事件的工具名
//
// 只输出 facetindex.tsv：`种类:值 <TAB> 事件号列表`
//   —— 块的"本体"不落盘，查询命中后现拆（投影可重算）
//
// 用法：node mkfacets.mjs --root <目录>

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeIndex } from './encode.mjs';
import { splitFacets } from './facets.mjs';
import { loadNames } from './names.mjs';
import { loadDict } from './seg.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ROOT = arg('root', defaultDataRoot());
const NAMES = loadNames(ROOT);

// 先加载词典（索引和查询用同一套分词）
for (const f of ['dict-merged.txt', 'dict.txt']) {
  const fp = path.join(ROOT, f);
  if (fs.existsSync(fp)) { loadDict(fp); break; }
}

const evPath = path.join(ROOT, 'events.jsonl');
if (!fs.existsSync(evPath)) { console.error('没有 events.jsonl：' + ROOT); process.exit(2); }

// --if-stale：索引没落后就什么都不做（给"醒来时自愈"用，避免每次白等 30 秒）
const META = path.join(ROOT, 'facetindex.meta.json');
const IF_STALE = process.argv.includes('--if-stale');
const evCountNow = fs.readFileSync(evPath, 'utf8').split('\n').filter((x) => x.trim()).length;
if (IF_STALE && fs.existsSync(META)) {
  try {
    const m = JSON.parse(fs.readFileSync(META, 'utf8'));
    if (m.events === evCountNow) {
      console.log('索引是最新的（' + evCountNow + ' 条），跳过');
      process.exit(0);
    }
    console.log('索引落后了：' + m.events + ' → ' + evCountNow + ' 条，重建');
  } catch { }
}

const inv = new Map();          // 'kind:value' → Set(eventN)
let events = 0, facets = 0;

for (const line of fs.readFileSync(evPath, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  let ev;
  try { ev = JSON.parse(line); } catch { continue; }
  events++;
  for (const [k, v] of splitFacets(ev, NAMES)) {
    facets++;
    const key = k + ':' + v;
    if (!inv.has(key)) inv.set(key, new Set());
    inv.get(key).add(ev.n);
  }
}

const out = new Map();
for (const [k, s] of inv) out.set(k, [...s]);

fs.writeFileSync(path.join(ROOT, 'facetindex.tsv'), encodeIndex(out));

const size = (p) => fs.existsSync(p) ? fs.statSync(p).size : 0;
console.log('事件       ' + events + ' 条');
console.log('拆出       ' + facets + ' 块（平均每事件 ' + (facets / events).toFixed(1) + ' 块）');
console.log('不同取值   ' + out.size + ' 个');
console.log('facetindex.tsv  ' + (size(path.join(ROOT, 'facetindex.tsv')) / 1048576).toFixed(2) + ' MB');

// 记下"这份索引是按多少条事件建的"——下次醒来据此判断要不要重建
fs.writeFileSync(META, JSON.stringify({
  events: events, built: new Date().toISOString(), facets,
}));

// 事件数变了，重心统计的缓存也失效了
const fb = path.join(ROOT, 'focus-baseline.json');
if (fs.existsSync(fb)) { fs.unlinkSync(fb); console.log('focus 基线缓存已清（事件数变了）'); }
console.log('（块本体不落盘，查询时现拆）');
