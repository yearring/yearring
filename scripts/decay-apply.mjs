#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// decay-apply.mjs —— 把「衰减 + 重要度」真的接进排序（2026-12-18，v0.1.4）
//
// 以前 decay2.mjs / salience.mjs 只是躺在包里：没有任何代码 import 它们。
// 这里把它们接到 state.json 上——core.mjs 的 selfScore 本来就读 state.items[n].s / cold，
// 所以接完以后，检索的「自身分」才真的是幂律衰减 + 重要度地板。
//
// 用法：node decay-apply.mjs [--root <data>] [--dry] [--now <ISO>]
//
// 每条：
//   last = 上次被想起(lastRefAt) 或 原话的时间(at)
//   s = scoreOf(last, refs, now, salienceOf(ev))
//   cold = coldSet([{n,s,days}...])
// 重要度是地板：重要的事，放很久也不会沉底。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreOf, coldSet, START } from './decay2.mjs';
import { salienceOf } from './salience.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const flag = (k) => process.argv.includes('--' + k);
const ROOT = arg('root', defaultDataRoot());
const DRY = flag('dry');
const NOW = arg('now', '') ? Date.parse(arg('now')) : Date.now();
const EVENTS = path.join(ROOT, 'events.jsonl');
const STATE = path.join(ROOT, 'state.json');

if (!fs.existsSync(EVENTS)) { console.log('decay-apply：没有 events.jsonl，先落库再来。'); process.exit(0); }
let events = [];
try {
  for (const l of fs.readFileSync(EVENTS, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    try { const o = JSON.parse(l); if (o && o.n != null) events.push(o); } catch { }
  }
} catch (e) { console.log('decay-apply：读 events 失败：' + String(e && e.message || e).slice(0, 120)); process.exit(1); }

let state = { version: 2, items: {} };
try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { }
if (!state.items || typeof state.items !== 'object') state.items = {};

let added = 0, floored = 0, coldN = 0;
const list = [];
for (const ev of events) {
  const n = Number(ev.n);
  let it = state.items[n];
  if (!it) { it = state.items[n] = { s: START, refs: 0, lastRefAt: null, cold: false }; added++; }
  const at = Date.parse(ev.at);
  const last = it.lastRefAt ? Date.parse(it.lastRefAt) : at;
  const sal = salienceOf(ev);
  const s = scoreOf(Number.isFinite(last) ? last : NOW, it.refs || 0, NOW, sal);
  it.s = Math.round(s * 1000) / 1000;
  it.sal = Math.round(sal * 1000) / 1000;
  const days = Number.isFinite(at) ? Math.max(0, (NOW - at) / 86400000) : 0;
  list.push({ n, s, days });
  if (sal * START >= s - 1e-9) floored++;
}
const cold = coldSet(list);
for (const x of list) { const it = state.items[x.n]; if (it) it.cold = cold.has(x.n); }
coldN = cold.size;

if (!DRY) {
  state.lastDecayAt = new Date(NOW).toISOString();
  const tmp = STATE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
  fs.renameSync(tmp, STATE);
}
const ss = list.map((x) => x.s).sort((a, b) => a - b);
const med = ss.length ? ss[Math.floor(ss.length / 2)] : 0;
console.log('衰减 + 重要度' + (DRY ? '（dry）' : '') + '：' + list.length + ' 条 → 冷 ' + coldN + ' 条；重要度地板 ' + floored + ' 条；s 中位 ' + med.toFixed(2) + '（新增 ' + added + '）');
