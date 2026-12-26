#!/usr/bin/env node
// health.mjs — read-only Yearring health check (v0.2.0 first slice).
// It never reads private chat text and never writes memory. It only reads state/stats files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { defaultDataRoot } from './paths.mjs';
import { spawnSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ROOT = arg('root', defaultDataRoot());
const NOW = arg('now', null) ? new Date(arg('now', null)) : new Date();
const JSON_OUT = process.argv.includes('--json');
const readJson = (f) => { let text; try { text = fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return { missing: true }; return { invalid: true, error: String(e && e.code || e) }; } try { return { value: JSON.parse(text) }; } catch { return { invalid: true }; } };
const sj = readJson('sync-all.state.json'); const st = sj.value || null;
const shj = readJson('sync-schedule.json'); const sched = shj.value || {};
const issues = [];
const warn = (s) => { if (!issues.includes(s)) issues.push(s); };
let critical = false, warning = false;
const sync = { lastSuccessAt: null, source: null };
if (st) {
  sync.lastSuccessAt = st.lastSuccessAt || null;
  sync.source = st.lastSuccessSource || null;
  if ((st.consecutiveFailures || 0) >= 3) { critical = true; warn('SYNC_FAILING_3'); }
  else if ((st.consecutiveFailures || 0) > 0 || st.lastAttemptResult === 'failed' || st.lastAttemptResult === 'partial') { warning = true; warn('SYNC_LAST_ATTEMPT_FAILED'); }
} else { warning = true; warn(sj.invalid ? 'SYNC_STATE_UNREADABLE' : 'SYNC_STATE_MISSING'); }

const schedBad = shj.invalid === true;
const enabled = schedBad ? false : sched.enabledByUser === true;
if (schedBad) { warning = true; warn('SCHEDULE_STATE_UNREADABLE'); }
const scheduler = { enabledByUser: schedBad ? null : enabled, state: schedBad ? 'unknown' : (enabled ? (sched.state || 'unknown') : 'manual'), lastTaskSuccessAt: sched.lastTaskSuccessAt || null };
if (enabled && sched.taskName) {
  const all = spawnSync('schtasks.exe', ['/Query', '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
  if (all.error || all.status !== 0) scheduler.state = 'unknown';
  else if (!String(all.stdout).includes(sched.taskName)) { const one = spawnSync('schtasks.exe', ['/Query', '/TN', sched.taskName, '/XML'], { encoding: 'buffer', timeout: 15000 }); const e = new TextDecoder('gbk').decode(one.stderr || Buffer.alloc(0)) + ' ' + new TextDecoder('gbk').decode(one.stdout || Buffer.alloc(0)); scheduler.state = (!one.error && one.status !== 0 && /系统找不到指定的文件|cannot find the file specified|does not exist|not exist|没有与指定/i.test(e)) ? 'missing' : 'unknown'; }
  else {
    const q = spawnSync('schtasks.exe', ['/Query', '/TN', sched.taskName, '/XML'], { encoding: 'buffer', timeout: 15000 });
    if (q.error || q.status !== 0) scheduler.state = 'unknown';
    else {
    const xml = new TextDecoder('gbk').decode(q.stdout);
    const expect = path.join(ROOT, 'sync-task-' + sched.installId + '.cmd').replace(/\//g, '\\');
    let goodWrap = false;
    try { const ws = fs.statSync(expect); if (ws.isFile()) goodWrap = sched.wrapperSha256 ? crypto.createHash('sha256').update(fs.readFileSync(expect)).digest('hex') === sched.wrapperSha256 : true; } catch { }
    const exs = [...xml.matchAll(/<Exec>([\s\S]*?)<\/Exec>/g)];
    let goodExec = false;
    if (exs.length === 1) {
      const ex = exs[0][1];
      const cmd = (ex.match(/<Command>([\s\S]*?)<\/Command>/) || [])[1] || '';
      const norm = cmd.trim().replace(/^"|"$/g, '').replace(/\//g, '\\');
      const args = (ex.match(/<Arguments>([\s\S]*?)<\/Arguments>/) || [])[1] || '';
      goodExec = !!sched.installId && norm === expect && args.trim() === '';
    }

    const pm = (xml.match(/<Principals>([\s\S]*?)<\/Principals>/) || [])[1] || '';
    const uid = (pm.match(/<UserId>([\s\S]*?)<\/UserId>/) || [])[1] || '';
    const who = spawnSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'buffer', timeout: 15000 });
    const whoSid = who.status === 0 ? (new TextDecoder('gbk').decode(who.stdout || Buffer.alloc(0)).match(/S-1-[0-9-]+/) || [])[0] : null;
    if (!whoSid) scheduler.state = 'unknown';
    else if (uid.trim() !== whoSid) scheduler.state = 'foreign';
    else if (!goodExec || !goodWrap) scheduler.state = 'foreign';
    else {
      const trig = (xml.match(/<Triggers>([\s\S]*?)<\/Triggers>/) || [])[1] || '';
      if (!trig.trim()) scheduler.state = 'unknown';
      else if (/<Settings>[\s\S]*?<Enabled>false<\/Enabled>/i.test(xml) || /<Enabled>false<\/Enabled>/i.test(trig)) scheduler.state = 'disabled';
      else scheduler.state = 'installed';
    }
  }}
}
if (enabled) {
  const ts = scheduler.lastTaskSuccessAt ? Date.parse(scheduler.lastTaskSuccessAt) : 0;
  const ageMin = ts ? Math.round((NOW.getTime() - ts) / 60000) : null;
  if (scheduler.state === 'missing' || scheduler.state === 'disabled') { critical = true; warn('TASK_MISSING'); }
  else if (scheduler.state === 'foreign' || scheduler.state === 'unknown') { warning = true; warn('TASK_OWNERSHIP_UNKNOWN'); }
  else if ((sched.lastTaskFailures || 0) >= 3) { critical = true; warn('TASK_FAILING_3'); }
  else if (!ts) { warning = true; warn('TASK_NOT_YET_SUCCEEDED'); }
  else if (sched.lastTaskResultCode === 3) { warning = true; warn('TASK_BUSY_LAST'); }
  else if (sched.lastTaskResultCode && sched.lastTaskResultCode !== 0) { warning = true; warn('TASK_LAST_FAILED'); }
  else if (ageMin > 75) { warning = true; warn('SCHEDULE_STALE_MAYBE_ASLEEP'); }
}

let idx = { state: 'unknown', pending: null };
try {
  const s = fs.statSync(path.join(ROOT, 'facetindex.tsv'));
  const eventCount = st && Number.isFinite(st.eventCount) ? st.eventCount : null;
  let meta = null; try { meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'facetindex.meta.json'), 'utf8')); } catch { }
  const covered = meta && Number.isFinite(meta.events) ? meta.events : null;
  idx = { state: eventCount === null || covered === null ? 'unknown' : (covered === eventCount ? 'covered' : (covered < eventCount ? 'pending' : 'unknown')), pending: eventCount === null || covered === null ? null : covered < eventCount, lastIndexAt: s.mtime.toISOString(), events: eventCount, indexed: covered };
  if (eventCount === null) warn('EVENT_COUNT_UNKNOWN');
  else if (covered === null) warn('INDEX_COVERAGE_UNKNOWN');
  else if (covered < eventCount) { idx.pendingEvents = eventCount - covered; warn('INDEX_PENDING'); }
  else if (covered > eventCount) warn('INDEX_COVERAGE_INCONSISTENT');
} catch { warn('INDEX_STATE_MISSING'); }
if (idx.state === 'unknown' && !issues.includes('INDEX_COVERAGE_UNKNOWN') && !issues.includes('INDEX_STATE_MISSING')) warn('INDEX_COVERAGE_UNKNOWN');
try {
  const es = fs.statSync(path.join(ROOT, 'events.jsonl'));
  if (!es.isFile()) { warning = true; warn('EVENTS_FILE_NOT_FILE'); }
  else if ((st ? (st.eventCount || 0) : 0) > 0 && es.size === 0) { warning = true; warn('EVENTS_FILE_EMPTY_UNEXPECTED'); }
} catch { warning = true; warn('EVENTS_FILE_MISSING'); }
let overall = critical ? 'critical' : (issues.length ? 'attention' : 'ok');
let nextStep = 'NONE';
if (!st) nextStep = 'RUN_SYNC_MANUAL';
else if (critical) nextStep = 'CHECK_SETUP';
else if (warning) nextStep = 'CHECK_STATUS';
else if (issues.length) nextStep = 'CHECK_STATUS';
const out = { schemaVersion: 1, overall, scheduler: { enabledByUser: scheduler.enabledByUser, state: scheduler.state, lastTaskSuccessAt: scheduler.lastTaskSuccessAt }, sync, index: idx, issues, nextStep };
if (JSON_OUT) { process.stdout.write(JSON.stringify(out) + '\n'); } else {
  const zh = { ok: '正常', attention: '要注意', critical: '严重' };
  console.log('年轮体检：' + (zh[overall] || overall));
  console.log('  调度：' + (scheduler.enabledByUser === null ? '未知（调度状态读取失败）' : (enabled ? scheduler.state : '未启用自动同步（手动模式）')));
  console.log('  上次同步成功：' + (sync.lastSuccessAt || '未知') + (sync.source ? '（' + sync.source + '）' : ''));
  console.log('  索引：' + idx.state);
  if (issues.length) console.log('  问题/未知：' + issues.join('、'));
}
process.exitCode = critical ? 2 : (overall === 'ok' ? 0 : 1);
