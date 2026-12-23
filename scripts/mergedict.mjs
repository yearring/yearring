#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// mergedict.mjs —— 合并 jieba 常用词 + 我们自己语料里发现的词
//
// 自己发现的词给更高频次，让最长匹配优先选它
// 输出：<root>/dict-merged.txt
//
// 用法：node mergedict.mjs --root <目录>

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ROOT = arg('root', defaultDataRoot());

const merged = new Map();

const jiebaPath = path.join(ROOT, 'dict.txt');
const jiebaCount = fs.existsSync(jiebaPath) ? fs.readFileSync(jiebaPath, 'utf8').split('\n').filter(Boolean).length : 0;
if (jiebaCount) {
  for (const line of fs.readFileSync(jiebaPath, 'utf8').split('\n')) {
    if (!line) continue;
    const sp = line.indexOf(' ');
    if (sp < 0) continue;
    merged.set(line.slice(0, sp), Number(line.slice(sp + 1)) || 1);
  }
}

// ★ 2026-12-14 种·第二刀：底本不再只认 jieba 的 dict.txt。
//   为什么：2026-12-14 查出来 dict.txt（jieba 原版）在这台机器上已经找不到了；
//   要是照老逻辑跑一次，72,696 条的成品会被重建的 8,322 条盖掉——分词直接崩。
//   新规矩：底本优先级 ① dict.txt（有就用）② **已有的 dict-merged.txt（累积底本）** ③ 空。
//     而且**只增不删**：老词条一个都不许丢，新词按「取较大频次」并入。
//   新装的机器两样都没有 → 从空白开始长，正好是发布版要的行为。
const mergedPath = path.join(ROOT, 'dict-merged.txt');
let carried = 0;
if (fs.existsSync(mergedPath)) {
  for (const line of fs.readFileSync(mergedPath, 'utf8').split('\n')) {
    if (!line) continue;
    const sp = line.indexOf(' ');
    const w = sp < 0 ? line : line.slice(0, sp);
    const f = sp < 0 ? 1 : (Number(line.slice(sp + 1)) || 1);
    if (!w) continue;
    if (!merged.has(w)) carried++;
    merged.set(w, Math.max(merged.get(w) || 0, f));
  }
}

const foundPath = path.join(ROOT, 'found-words.txt');
const found = fs.existsSync(foundPath) ? fs.readFileSync(foundPath, 'utf8').split('\n').filter(Boolean) : [];
let added = 0;
// 以代词/助词开头的组合几乎全是跨词碎片（你躺、我觉、这就…），一律不要。
// 这是自建词典最容易过拟合的地方：真实中文词极少以这些字开头。
const BAD_START = new Set('你我他她它这那个的了着吗呢吧啊呀嘛么很就也还都是不没在有和与把被给从对为'.split(''));

let dropped = 0;
for (const line of found) {
  const sp = line.indexOf(' ');
  const w = sp < 0 ? line : line.slice(0, sp);
  const c = sp < 0 ? 1 : (Number(line.slice(sp + 1)) || 1);
  if (!w) continue;
  if (BAD_START.has(w[0])) { dropped++; continue; }
  if (!merged.has(w)) added++;
  merged.set(w, Math.max(merged.get(w) || 0, c * 10));      // 自己语料的词优先
}
console.log('以虚词开头被剔掉 ' + dropped + ' 个');

const out = [...merged.entries()].sort((a, b) => b[1] - a[1]).map(([w, f]) => w + ' ' + f).join('\n') + '\n';
fs.writeFileSync(path.join(ROOT, 'dict-merged.txt'), out);

console.log('jieba 常用词 ' + jiebaCount + ' + 旧成品带来 ' + carried + ' + 自己发现 ' + found.length + '（其中新增 ' + added + '）');
console.log('合并后 ' + merged.size + ' 条，' + (Buffer.byteLength(out) / 1024).toFixed(0) + ' KB');
