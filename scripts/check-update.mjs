#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// check-update.mjs —— 年轮·种 的更新提示（「拉」，不推送，也不上报任何东西）
//
// 用法：
//   node scripts/check-update.mjs [--root <data>] [--every-sec 86400] [--force] [--verbose] [--current x.y.z]
//
// 只读 GitHub Release 的公开信息；网络不通就安静跳过、退出码仍是 0（不能影响年轮）。
// sync-all.mjs 里一天会顺手调它一次。有新版本才说一句。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const flag = (k) => process.argv.includes('--' + k);
const ROOT = arg('root', defaultDataRoot());
const EVERY = Number(arg('every-sec', '0')) || 0;
const API = 'https://api.github.com/repos/yearring/yearring/releases/latest';
const ISSUES = 'https://github.com/yearring/yearring/issues';

function readVersion() {
  const cur = arg('current', '');
  if (cur) return String(cur).replace(/^v/i, '');
  try {
    const t = fs.readFileSync(path.join(HERE, '..', '版本.txt'), 'utf8');
    const m = t.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
    if (m) return m[1];
  } catch { }
  return '';
}

function cmp(a, b) {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function statePath() { return path.join(ROOT, 'update-check.json'); }
function readState() { try { return JSON.parse(fs.readFileSync(statePath(), 'utf8')); } catch { return {}; } }
function writeState(o) { try { fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(statePath(), JSON.stringify(o, null, 2)); } catch { } }

async function main() {
  const cur = readVersion();
  if (!cur) { if (flag('verbose')) console.log('（找不到版本.txt，跳过更新检查）'); return; }
  const st = readState();
  if (EVERY > 0 && !flag('force') && st.lastCheckedAt && (Date.now() - Date.parse(st.lastCheckedAt)) < EVERY * 1000) return;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4000);
  try {
    const res = await fetch(API, {
      headers: { 'User-Agent': 'yearring-seed-update-check', 'Accept': 'application/vnd.github+json' },
      signal: ac.signal,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    const latest = String(j.tag_name || j.name || '').replace(/^v/i, '');
    const url = j.html_url || 'https://github.com/yearring/yearring/releases';
    if (!latest) throw new Error('no tag_name');
    writeState({ lastCheckedAt: new Date().toISOString(), latest, url });
    if (cmp(latest, cur) > 0) {
      console.log('🔔 年轮·种 有新版本 v' + latest + '（你装的是 v' + cur + '）。更新说明：' + url);
    } else if (flag('verbose')) {
      console.log('年轮·种 已是最新（v' + cur + '）');
    }
  } catch (e) {
    if (flag('verbose')) console.log('（更新检查没成功：' + String(e && e.message || e).slice(0, 80) + '；不影响年轮。想反馈：' + ISSUES + '）');
  } finally {
    clearTimeout(timer);
  }
}

main().catch((e) => { if (flag('verbose')) console.log('（更新检查出错：' + String(e && e.message || e).slice(0, 80) + '）'); });
