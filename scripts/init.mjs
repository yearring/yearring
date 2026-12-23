#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// init.mjs —— 给「种」在别人家建一个空库（把抽屉给出去，不塞东西）
// 用法：node init.mjs --data <数据目录>
// 2026-12-14：空库启动第一步。只新建「缺的文件」，已有的一个字节都不动——所以可以重复跑。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const DATA = arg('data', defaultDataRoot());

const seed = {
  'events.jsonl': '',
  'facetindex.tsv': '',
  'state.json': '{\n  "items": {}\n}\n',
  'links.json': '{\n  "B": []\n}\n',
  'npos.json': '[]',
  'offsets.json': '{}',
  'found-words.txt': '',
  'dict-merged.txt': '',
  'sync-all.state.json': '{}',
};

fs.mkdirSync(DATA, { recursive: true });
let made = 0, kept = 0;
for (const [name, content] of Object.entries(seed)) {
  const p = path.join(DATA, name);
  if (fs.existsSync(p)) { kept++; continue; }
  fs.writeFileSync(p, content, 'utf8');
  made++;
  console.log('建了 ' + name);
}
console.log('空库就绪：' + DATA);
console.log('（新建 ' + made + ' 个，已有 ' + kept + ' 个没动）');
console.log('下一步：跑一次 sync-all 让它开始落库。');
