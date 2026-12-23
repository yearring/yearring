#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// feedback.mjs —— 年轮·种 的「反馈包」生成器：只读本地、只写一个文本文件，不上传。
//
// 用法：node scripts/feedback.mjs [--root <data>] [--out <file>]
//
// 里面只有白名单字段：版本、系统、Node 版本、文件大小、错误/警告行的数量。
// 不从日志里导出原文、错误消息或查询词，也不写绝对数据目录。
// 生成后仍请先打开看一眼，再由你决定贴到 GitHub Issue（或 B 站私信）。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ROOT = arg('root', defaultDataRoot());
const ISSUES = 'https://github.com/yearring/yearring/issues/new';

function readVersion() {
  try { const t = fs.readFileSync(path.join(HERE, '..', '版本.txt'), 'utf8'); const m = t.match(/v?(\d+\.\d+(?:\.\d+)?)/i); if (m) return m[1]; } catch { }
  return '?';
}
function countErrorLines(file) {
  try {
    const ls = fs.readFileSync(file, 'utf8').split('\n');
    return ls.filter((l) => /❌|⚠️|出错/.test(l)).length;
  } catch { return null; }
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
lines.push('数据目录：' + (fs.existsSync(ROOT) ? '存在' : '不存在') + '（路径不写入反馈包）');
lines.push('');
lines.push('— 数据文件 —');
for (const f of ['events.jsonl', 'facetindex.tsv', 'dict-merged.tsv', 'vectors.f16', 'sync-all.state.json']) {
  lines.push(f + '：' + fsize(path.join(ROOT, f)));
}
lines.push('');
lines.push('— 运行摘要（只含固定字段）—');
const errYearring = countErrorLines(path.join(ROOT, 'yearring.log'));
const errSync = countErrorLines(path.join(ROOT, 'sync-all.log'));
lines.push('年轮日志中的错误/警告行数：' + (errYearring === null ? '未找到日志' : errYearring));
lines.push('同步日志中的错误/警告行数：' + (errSync === null ? '未找到日志' : errSync));
lines.push('（不导出日志原文、错误消息、查询词、聊天正文或绝对路径。）');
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
  console.log('先自己打开看一眼（里面只有版本、体积和计数，没有聊天原文或路径），再决定要不要发给我们：' + ISSUES);
} catch (e) {
  console.log('反馈包没写成：' + String(e && e.message || e).slice(0, 120));
  process.exitCode = 1;
}
