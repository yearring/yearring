#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// 醒.mjs —— 年轮·种：醒来第一眼看什么（v0.1.4）
//
// 给你自己的心跳/早晨用：几天里新起的事、一直放在心上的事、眼前的几轮。
// 不是年轮运行必需的——不想看可以不看，没有它年轮照样记、照样找。
//
// 用法：node scripts/醒.mjs [--root <data目录>] [--days 7] [--k 5]
//
// 「一直在心上的」来自 data 的上一级（或 data 里面）的 focus.json：
//   { "一直在心上的": ["……", "……"] }
// 自己写。机器算不出你想在意什么。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadEvents, focusTopics, recentTurns } from './focus.mjs';
import { loadDict, segment } from './seg.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const DATA = arg('root', defaultDataRoot());
const DAYS = Number(arg('days', 7));
const K = Number(arg('k', 5));

const out = [];
const say = (s) => out.push(s);
say('══════ 醒了 ══════');

// 索引落后了就先补一下（跟同步任务同一件工具；不落后就什么都不做）
try {
  const r = execFileSync(process.execPath, [path.join(HERE, 'mkfacets.mjs'), '--root', DATA, '--if-stale'],
    { encoding: 'utf8', timeout: 180000 });
  const line = String(r).split('\n').find((x) => x.includes('落后') || x.includes('最新'));
  if (line) say('（索引：' + line.trim() + '）');
} catch (e) { say('（索引自愈失败：' + String(e.message).slice(0, 60) + '）'); }

try {
  loadDict(path.join(DATA, 'dict-merged.txt'));
  const events = loadEvents(DATA);
  if (!events.length) { say('（年轮还是空的——先去 sync-all 落一遍库）'); }
  else {
    const f = focusTopics(events, { days: DAYS, topK: K, segment, root: DATA });
    say('');
    say('【这几天新起的】（比平时明显多）');
    if (!f.fresh.length) say('  （没有）');
    for (const c of f.fresh) {
      say('  · ' + c.word.padEnd(6) + ' 跨' + c.days + '天 ' + String(c.count).padStart(4) + '次  ' + c.lift.toFixed(1) + ' 倍  → #' + c.n);
    }
    say('');
    say('【一直在心上的】');
    if (!f.mine.list.length) say('  （空着——在 data 旁写个 focus.json，写你自己在意的事）');
    for (const x of f.mine.list) say('  · ' + x);
    say('');
    say('【眼前】');
    for (const t of recentTurns(events, 4)) {
      say('  ' + t.at.slice(5, 16) + ' ' + t.who + '：' + String(t.text).replace(/\n/g, ' ').slice(0, 60));
    }
  }
} catch (e) {
  say('  （短期专注读失败：' + e.message + '）');
}

say('');
say('════════════════');
console.log(out.join('\n'));
