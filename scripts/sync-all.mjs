#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// sync-all.mjs —— 一次跑完：扫所有会话 → 增量落库 → （到点才）重建索引 → 补向量
//
// 设计要点：
//   · **一次执行，不做常驻循环** —— 频率交给 Windows 计划任务。
//     常驻进程会崩、会卡、会被我自己打断；一次性的东西更可靠。
//   · **时间参数可配** —— 否则模拟和真实就是两套行为，模拟白做。
//   · **单实例锁** —— 两个同时跑会把 offsets.json 写坏（写坏要重抽全库）。
//   · **失败留痕，不疯重试** —— 连续失败留在 state 里，让 醒.mjs 报出来。
//   · **可关** —— 不挂计划任务、手动跑，照样能用。
//
// 用法：
//   node sync-all.mjs --root <data> [--sessions <dir>] [--dry]
//                     [--index-every-sec 7200] [--lock-ttl-sec 1800]
//                     [--python <venv python>] [--no-vector]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const flag = (k) => process.argv.includes('--' + k);

const ROOT = arg('root', defaultDataRoot());
const SESSIONS = arg('sessions', path.join(os.homedir(), '.dsh', 'sessions'));
const INDEX_EVERY = Number(arg('index-every-sec', 7200));      // 2 小时
const DICT_EVERY = Number(arg('dict-every-sec', 72000));       // 词典：20 小时（一天一次；错过的那天开机后会补）
const DECAY_EVERY = Number(arg('decay-every-sec', 86400));      // 衰减+重要度：一天一次（v0.1.4）
const LOCK_TTL = Number(arg('lock-ttl-sec', 1800));             // 锁过期 30 分钟
const PY = arg('python', path.join(HERE, 'embed-venv', 'Scripts', 'python.exe'));
const NO_VECTOR = flag('no-vector');
const DRY = flag('dry');

const LOCK = path.join(ROOT, '.sync-all.lock');
const STATE = path.join(ROOT, 'sync-all.state.json');
const LOG = path.join(ROOT, 'sync-all.log');

// 不抽的会话（目录名里含这些片段就跳过）。
// 2026-12-05：a87fa439 是从本会话**分支复制**出来的测试分支，带着同一段历史
// —— 抽进来就是重复，而且一次 3 万多条把抽取撑爆过。它已经归档，不该进年轮。
// 16f608a5（本会话）**不在此列**：真实发生过的日子，该进去。
const EXCLUDE = (arg('exclude', 'a87fa439') || '')
  .split(',').map((s) => s.trim()).filter(Boolean);

const say = (s) => {
  const line = '[' + new Date().toISOString().slice(11, 19) + '] ' + s;
  console.log(line);
  try { fs.appendFileSync(LOG, line + '\n'); } catch { }
};

// ── 单实例锁
function takeLock() {
  try {
    const st = fs.statSync(LOCK);
    const age = (Date.now() - st.mtimeMs) / 1000;
    if (age < LOCK_TTL) {
      const pid = Number(fs.readFileSync(LOCK, 'utf8').trim().split(' ')[0]);
      let alive = false;
      try { process.kill(pid, 0); alive = true; } catch { alive = false; }
      if (alive) return { ok: false, why: '另一个实例还在跑（PID ' + pid + '，' + Math.round(age) + ' 秒前）' };
      say('锁是死的（PID ' + pid + ' 不在了），接管');
    } else {
      say('锁过期（' + Math.round(age) + ' 秒），接管');
    }
  } catch { /* 没有锁，正常 */ }
  // 决定接管之后，得先把旧锁删掉，不然 'wx' 会 EEXIST
  try { fs.unlinkSync(LOCK); } catch { }
  try {
    fs.writeFileSync(LOCK, process.pid + ' ' + new Date().toISOString(), { flag: 'wx' });
    return { ok: true };
  } catch (e) {
    return { ok: false, why: '拿不到锁：' + e.message };
  }
}
function dropLock() { try { fs.unlinkSync(LOCK); } catch { } }

// ── 状态
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; }
}
function saveState(s) {
  try { fs.writeFileSync(STATE, JSON.stringify(s, null, 1)); } catch { }
}

function main() {
  const lock = takeLock();
  if (!lock.ok) { say('跳过：' + lock.why); process.exit(0); }

  try {
    const state = loadState();
    let totalNew = 0, filesTouched = 0, failures = 0;

    // ── ① 扫会话文件
    if (!fs.existsSync(SESSIONS)) {
      say('会话目录不存在：' + SESSIONS);
      process.exit(2);
    }
    const files = [];
    const skipped = [];
    for (const top of fs.readdirSync(SESSIONS)) {
      const p = path.join(SESSIONS, top);
      let st; try { st = fs.statSync(p); } catch { continue; }
      if (!st.isDirectory()) continue;
      for (const sub of fs.readdirSync(p)) {
        // EXCLUDE：目录名里含黑名单片段就跳过（分支复制品、测试分支）
        if (EXCLUDE.some((x) => sub.includes(x) || top.includes(x))) { skipped.push(sub); continue; }
        const f = path.join(p, sub, 'session.v4.jsonl.zstd');
        try {
          const fs2 = fs.statSync(f);
          files.push({ path: f, size: fs2.size, mtime: fs2.mtimeMs });
        } catch { }
      }
    }
    if (skipped.length) say('排除 ' + skipped.length + ' 个会话：' + skipped.slice(0, 5).join(', ') + (skipped.length > 5 ? ' …' : ''));
    files.sort((a, b) => a.mtime - b.mtime);
    say('扫到 ' + files.length + ' 个会话文件');

    // ── ② 逐个增量 sync（只有增长的才处理）
    const offsets = JSON.parse((() => {
      try { return fs.readFileSync(path.join(ROOT, 'offsets.json'), 'utf8'); } catch { return '{}'; }
    })());
    for (const f of files) {
      // key 必须和 sync.mjs 一致：<会话目录名>/session.v4.jsonl.zstd
      // （我之前只取目录名，结果 94 个全被判成"没登记"）
      const key = path.basename(path.dirname(f.path)) + '/' + path.basename(f.path);
      const done = offsets[key] ? (offsets[key].byteOffset || 0) : 0;
      if (f.size <= done) continue;                 // 没增长，跳过

      filesTouched++;
      if (DRY) { say('  （dry）会处理 ' + key + '：' + done + ' → ' + f.size); continue; }
      try {
        const out = execFileSync(process.execPath, [path.join(HERE, 'sync.mjs'),
          '--session', f.path, '--root', ROOT], { encoding: 'utf8', timeout: 300000, windowsHide: true });
        const m = String(out).match(/导入 (\d+) 条/);
        const n = m ? Number(m[1]) : 0;
        totalNew += n;
        if (n > 0) say('  ' + key + '：+' + n + ' 条');
      } catch (e) {
        failures++;
        say('  ❌ ' + key + ' 失败：' + String(e.message).slice(0, 100));
      }
    }
    say('这次新增 ' + totalNew + ' 条（处理了 ' + filesTouched + ' 个有增长的会话）');

    // ── ②.5 词典：一天一次（findwords → mergedict）—— 词典变了插件会自动重载（W20 2026-12-15）
    const lastDict = state.lastDictAt ? Date.parse(state.lastDictAt) : 0;
    const sinceDict = (Date.now() - lastDict) / 1000;
    const needDict = sinceDict >= DICT_EVERY;
    if (DRY) {
      say('（dry）词典：' + (needDict ? '会更新' : '跳过') + '（距上次 ' + Math.round(sinceDict) + ' 秒，阈值 ' + DICT_EVERY + '）');
    } else if (needDict) {
      try {
        const fw = execFileSync(process.execPath, [path.join(HERE, 'findwords.mjs'), '--root', ROOT],
          { encoding: 'utf8', timeout: 600000, windowsHide: true });
        const mfw = String(fw).match(/判为词\s+(\d+)/);
        const md = execFileSync(process.execPath, [path.join(HERE, 'mergedict.mjs'), '--root', ROOT],
          { encoding: 'utf8', timeout: 300000, windowsHide: true });
        const mm = String(md).match(/合并后\s+(\d+)/);
        say('  词典更新：自己发现 ' + (mfw ? mfw[1] : '?') + ' 词 → 合并后 ' + (mm ? mm[1] : '?') + ' 条');
        state.lastDictAt = new Date().toISOString();
      } catch (e) {
        failures++;
        say('  ❌ 词典更新失败：' + String(e.message).slice(0, 120));
      }
    }

    // ── ③ 索引/向量：到点才建
    const lastIndex = state.lastIndexAt ? Date.parse(state.lastIndexAt) : 0;
    const sinceIndex = (Date.now() - lastIndex) / 1000;
    // 2026-12-23：到点不只认“本轮新增”——上一轮漏下的积压，在没有新消息时也要补建。
    let indexBacklog = false;
    if (sinceIndex >= INDEX_EVERY && totalNew === 0) {
      try {
        const evCount = fs.readFileSync(path.join(ROOT, 'events.jsonl'), 'utf8').split('\n').filter((x) => x.trim()).length;
        let idxCount = null;
        try { idxCount = JSON.parse(fs.readFileSync(path.join(ROOT, 'facetindex.meta.json'), 'utf8')).events; } catch { }
        indexBacklog = evCount > 0 && (typeof idxCount !== 'number' || idxCount < evCount);
      } catch { indexBacklog = false; }
    }
    const needIndex = sinceIndex >= INDEX_EVERY && (totalNew > 0 || indexBacklog);

    if (DRY) {
      say('（dry）索引：' + (needIndex ? '会重建' : '跳过') + '（距上次 ' + Math.round(sinceIndex) + ' 秒，阈值 ' + INDEX_EVERY + '）');
    } else if (needIndex) {
      say('重建索引（距上次 ' + Math.round(sinceIndex) + ' 秒）…');
      try {
        const out = execFileSync(process.execPath, [path.join(HERE, 'mkfacets.mjs'), '--root', ROOT],
          { encoding: 'utf8', timeout: 900000, windowsHide: true });
        const m = String(out).match(/facetindex\.tsv\s+([\d.]+) MB/);
        say('  索引重建完成' + (m ? '，' + m[1] + ' MB' : ''));
        state.lastIndexAt = new Date().toISOString();

        // 有向量文件就必须更新——找不到 python 要报出来，不能安静跳过
        if (!NO_VECTOR && fs.existsSync(path.join(ROOT, 'vectors.f16'))) {
          if (!fs.existsSync(PY)) {
            failures++;
            say('  ⚠️ 有 vectors.f16 但找不到 python（' + PY + '），向量没更新');
          } else {
            const v = execFileSync(PY, ['-X', 'utf8', path.join(HERE, 'updatevec.py'), '--root', ROOT],
              { encoding: 'utf8', timeout: 1800000, windowsHide: true });
            const vm = String(v).match(/(增量：[^\n]+|向量是最新的[^\n]*|全量重建[^\n]*)/);
            say('  向量：' + (vm ? vm[1] : '（无输出）'));
          }
        }
      } catch (e) {
        failures++;
        say('  ❌ 索引/向量失败：' + String(e.message).slice(0, 120));
      }
    } else if (totalNew > 0 || indexBacklog) {
      say('索引先不建（距上次 ' + Math.round(sinceIndex) + ' 秒 < ' + INDEX_EVERY + '），等下次到点');
    }

    // ── ③.4 衰减 + 重要度：一天一次（把 decay2.mjs / salience.mjs 真的用到 selfScore）
    //   2026-12-18 v0.1.4 接的线。以前两个模块躺在包里没人 import。
    //   state.json 里 s / cold 本来就是 core.mjs selfScore 读的——现在由 decay-apply.mjs 按
    //   幂律衰减 + 重要度地板来算。失败照实记一笔，不影响这次落库。
    const lastDecayAt = state.lastDecayAt ? Date.parse(state.lastDecayAt) : 0;
    const sinceDecay = (Date.now() - lastDecayAt) / 1000;
    const needDecay = sinceDecay >= DECAY_EVERY;
    if (DRY) {
      say('（dry）衰减+重要度：' + (needDecay ? '会算' : '跳过') + '（距上次 ' + Math.round(sinceDecay) + ' 秒，阈值 ' + DECAY_EVERY + '）');
    } else if (needDecay) {
      try {
        const dd = execFileSync(process.execPath, [path.join(HERE, 'decay-apply.mjs'), '--root', ROOT],
          { encoding: 'utf8', timeout: 300000, windowsHide: true });
        const dl = String(dd).trim().split('\n').pop() || '';
        say(dl);
        state.lastDecayAt = new Date().toISOString();
      } catch (e) {
        failures++;
        say('  ❌ 衰减+重要度失败：' + String(e.message).slice(0, 120));
      }
    }

    // ── ③.5 年轮·种 更新提示：一天查一次 GitHub Release（只在有 版本.txt 的发布版里；失败不算这次失败）
    //   2026-12-17 加。查的是公开的 Release，不发任何东西出去。
    try {
      if (fs.existsSync(path.join(HERE, '..', '版本.txt'))) {
        const up = execFileSync(process.execPath, [path.join(HERE, 'check-update.mjs'), '--root', ROOT, '--every-sec', '86400'],
          { encoding: 'utf8', timeout: 9000, windowsHide: true });
        const ult = String(up).trim();
        if (ult) say(ult);
      }
    } catch { /* 查不到更新是常事，不能影响这次落库 */ }

    // ── ④ 状态
    state.lastRunAt = new Date().toISOString();
    state.lastNew = totalNew;
    state.consecutiveFailures = failures > 0 ? ((state.consecutiveFailures || 0) + 1) : 0;
    saveState(state);
    if (failures > 0) say('⚠️ 这次有 ' + failures + ' 处失败（连续 ' + state.consecutiveFailures + ' 次）');

    say('完成');
  } finally {
    dropLock();
  }
}

main();
