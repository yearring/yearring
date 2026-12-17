#!/usr/bin/env node
// feedback.mjs —— 年轮·种 的「反馈包」生成器：只读本地、只写一个文本文件，不上传。
//
// 用法：node scripts/feedback.mjs [--root <data>] [--out <file>]
//
// 里面只有：版本、系统、Node 版本、数据文件在不在、最近错误/警告的摘要。
// **不会带记忆原文**（yearring.log 里 q= 后面的正文会被删掉）。
// 生成后先请自己打开看一眼，再由你决定贴到 GitHub Issue（或 B 站私信）。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ROOT = arg('root', path.join(HERE, '..', 'data'));
const ISSUES = 'https://github.com/yearring/yearring/issues/new';

function readVersion() {
  try { const t = fs.readFileSync(path.join(HERE, '..', '版本.txt'), 'utf8'); const m = t.match(/v?(\d+\.\d+(?:\.\d+)?)/i); if (m) return m[1]; } catch { }
  return '?';
}
function clip(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; }
function scrub(line) {
  // 去掉正文：yearring.log 行尾的 q=… 与 ★ 后面的任何东西
  let s = String(line || '');
  s = s.replace(/\s+q=.*$/, '');
  s = s.replace(/★.*$/, '');
  return clip(s, 200);
}
function errorLines(file, n) {
  try {
    const ls = fs.readFileSync(file, 'utf8').split('\n');
    const hit = ls.filter((l) => /❌|⚠️|出错/.test(l)).slice(-n);
    return hit.map(scrub);
  } catch { return []; }
}
function fsize(p) { try { return (fs.statSync(p).size / 1024 / 1024).toFixed(1) + ' MB'; } catch { return '（还没有）'; } }

const stamp = new Date();
const pad = (n) => String(n).padStart(2, '0');
const ts = stamp.getFullYear() + pad(stamp.getMonth() + 1) + pad(stamp.getDate()) + '-' + pad(stamp.getHours()) + pad(stamp.getMinutes());
const desktop = path.join(os.homedir(), 'Desktop');
const defOut = path.join(fs.existsSync(desktop) ? desktop : os.homedir(), '年轮反馈-' + ts + '.txt');
const out = arg('out', defOut);

const lines = [];
lines.push('年轮·种 反馈包');
lines.push('生成时间：' + stamp.toLocaleString('zh-CN'));
lines.push('版本：v' + readVersion());
lines.push('系统：' + os.platform() + ' ' + os.release() + ' ' + process.arch);
lines.push('Node：' + process.version);
lines.push('DSH 版本：' + (process.env.DSH_VERSION || '（不知道，请补；在 DSH 的关于/版本里能看到）'));
lines.push('数据目录：' + ROOT);
lines.push('');
lines.push('— 数据文件 —');
for (const f of ['events.jsonl', 'facetindex.tsv', 'dict-merged.tsv', 'vectors.f16', 'sync-all.state.json']) {
  lines.push(f + '：' + fsize(path.join(ROOT, f)));
}
lines.push('');
lines.push('— 最近错误/警告（已去掉对话正文；只留摘要）—');
const e1 = errorLines(path.join(ROOT, 'yearring.log'), 12);
const e2 = errorLines(path.join(ROOT, 'sync-all.log'), 8);
const all = [...e1, ...e2];
if (all.length) for (const l of all) lines.push(l);
else lines.push('（没有找到错误/警告的日志行。）');
lines.push('');
lines.push('— 我遇到的事（请自己写）—');
lines.push('【在这里说说发生了什么：你想做什么、看到了什么、期待它怎样】');
lines.push('');
lines.push('— 发给我们 —');
lines.push('GitHub Issue：' + ISSUES);
lines.push('或 B 站私信（年轮发布视频的 UP）。发之前请自己看一眼这份文件。');
lines.push('');
try {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, lines.join('\n') + '\n', 'utf8');
  console.log('反馈包写好了：' + out);
  console.log('先自己打开看一眼（里面没有你的记忆原文），再决定要不要发给我们：' + ISSUES);
} catch (e) {
  console.log('反馈包没写成：' + String(e && e.message || e).slice(0, 120));
  process.exitCode = 1;
}
