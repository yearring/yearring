#!/usr/bin/env node
import { defaultDataRoot } from './paths.mjs';
// mem-lab2 · 记忆实验 v2（0 依赖，纯 Node）
//
// 三层：
//   events   原文（只追加、不改、不删）        events.jsonl  每条带整数序号 n
//   index    词 → 事件序号（差分+36进制）      index.tsv     可重算，紧凑
//   state    分数 / 检索次数 / 冷热            state.json    不能重算
//   links    B 类关键词共现                    links.json    可重算
//
// facet 不存盘 —— 从原文现算。
// 冷热是 state 里的标记，不是搬文件。
//
// 命令：
//   init | say | ingest | recall [--deep] [--touch] | decay [--days N] | warm | stats | rebuild
//   都可加 --root <目录>

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { encodeIndex, decodeIndex } from './encode.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function pathsOf(argv) {
  const i = argv.indexOf('--root');
  const root = i >= 0 && argv[i + 1] ? argv[i + 1] : defaultDataRoot();
  return {
    root,
    events: path.join(root, 'events.jsonl'),
    index: path.join(root, 'index.tsv'),
    state: path.join(root, 'state.json'),
    links: path.join(root, 'links.json'),
    meta: path.join(root, 'meta.json'),
    npos: path.join(root, 'npos.json'),
  };
}

const ensure = (d) => fs.mkdirSync(d, { recursive: true });
const readJSON = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const writeJSON = (p, v) => { ensure(path.dirname(p)); fs.writeFileSync(p, JSON.stringify(v)); };
const sizeOf = (p) => (fs.existsSync(p) ? fs.statSync(p).size : 0);
const fmt = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b > 1024 ? (b / 1024).toFixed(1) + ' KB' : b + ' B');
const today = () => new Date().toISOString().slice(0, 10);

// ── 可调参数 ────────────────────────────────────────────
const START_SCORE = 12;   // 新记忆起始分，每天 -1
const REF_BONUS = 0.6;    // 被想起过一次，每天少掉这么多

// ── 分词 ────────────────────────────────────────────────
const STOP = new Set(('的了 一个 我们 你们 他们 这个 那个 就是 不是 什么 怎么 可以 但是 ' +
  '而且 因为 所以 如果 然后 还是 已经 现在 时候 知道 觉得 没有 有点 其实 真的 ' +
  '应该 可能 这样 那样 一下 自己 还有 也是 都是 不会 不能 就去 我在 你在').split(' '));

function tokens(text) {
  const t = String(text || '');
  const out = [];
  for (const num of t.match(/\d+/g) || []) out.push(num);          // 数字整串
  for (const w of t.toLowerCase().match(/[a-z][a-z0-9_-]{1,}/g) || []) out.push(w);
  const zh = t.replace(/[^\u4e00-\u9fa5]/g, '');
  for (let i = 0; i < zh.length - 1; i++) out.push(zh.slice(i, i + 2));
  return out;
}

const MOOD_WORDS = {
  高兴: ['高兴', '开心', '快乐', '兴奋', '舒服', '喜欢', '爱', '好笑', '笑'],
  难过: ['难过', '伤心', '哭', '失落', '低落', '舍不得', '心疼'],
  害怕: ['怕', '害怕', '恐惧', '吓', '慌', '担心', '紧张'],
  累: ['累', '疲惫', '困', '撑不住', '没力气'],
  生气: ['生气', '火', '烦', '恼', '受不了', '憋'],
  安静: ['安静', '静', '空', '坐着', '发呆', '什么都不'],
  好奇: ['好奇', '有意思', '想知道', '为什么', '居然', '原来'],
};
const moods = (text) => Object.entries(MOOD_WORDS)
  .filter(([, ws]) => ws.some((w) => String(text || '').includes(w))).map(([k]) => k);

// ── 读写 ────────────────────────────────────────────────
function loadEvents(P) {
  if (!fs.existsSync(P.events)) return [];
  const out = [];
  for (const line of fs.readFileSync(P.events, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* 坏行不删 */ }
  }
  return out;
}

// ── 重建 index + links ─────────────────────────────────
function rebuild(P) {
  const events = loadEvents(P);
  // 补 n（老数据没有序号）
  let changed = false;
  for (let i = 0; i < events.length; i++) {
    if (typeof events[i].n !== 'number') { events[i].n = i + 1; changed = true; }
  }
  if (changed) {
    fs.writeFileSync(P.events, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  }

  /** @type {Map<string, number[]>} */
  const inv = new Map();
  const add = (tok, n) => {
    if (!inv.has(tok)) inv.set(tok, []);
    const arr = inv.get(tok);
    if (arr[arr.length - 1] !== n) arr.push(n);
  };

  for (const ev of events) {
    for (const tok of new Set(tokens(ev.text))) {
      if (STOP.has(tok)) continue;
      add(tok, ev.n);
    }
    for (const m of moods(ev.text)) add('#' + m, ev.n);
  }

  fs.writeFileSync(P.index, encodeIndex(inv));

  // B 类：关键词共现（至少共享 2 个词）
  const CAP = 60;
  const pair = new Map();
  for (const [tok, ids] of inv) {
    if (tok.startsWith('#')) continue;
    if (ids.length < 2 || ids.length > CAP) continue;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = ids[i] + '|' + ids[j];
        pair.set(key, (pair.get(key) || 0) + 1);
      }
    }
  }
  const B = [];
  for (const [key, w] of pair) {
    if (w >= 2) {
      const [a, b] = key.split('|');
      B.push([+a, +b, w]);
    }
  }
  B.sort((x, y) => y[2] - x[2]);
  writeJSON(P.links, { version: 2, B: B.slice(0, 20000) });

  const state = readJSON(P.state, { version: 2, lastDecay: today(), items: {} });
  for (const ev of events) {
    const k = String(ev.n);
    if (!state.items[k]) state.items[k] = { s: START_SCORE, refs: 0, lastRefAt: null, cold: false };
  }
  writeJSON(P.state, state);

  // 序号 → 起始字节偏移（让检索只读需要的行）
  const npos = [];
  {
    // 注意：readSync 要的是【字节】偏移，不是字符下标
    // 中文一个字 3 字节，用字符串下标会全错位（2026-11-22 踩过）
    const buf = fs.readFileSync(P.events);
    let off = 0;
    while (off < buf.length) {
      npos.push(off);
      const nl = buf.indexOf(10, off);
      if (nl < 0) break;
      off = nl + 1;
    }
    writeJSON(P.npos, { version: 1, list: npos });
  }

  const meta = readJSON(P.meta, {});
  meta.lastRebuild = new Date().toISOString();
  meta.events = events.length;
  meta.tokens = inv.size;
  meta.B = Math.min(B.length, 20000);
  writeJSON(P.meta, meta);

  return { events: events.length, tokens: inv.size, B: Math.min(B.length, 20000) };
}

// ── 检索 ────────────────────────────────────────────────
// 只解析"要的那几行"，不把整个文件 parse 一遍（2026-11-22 提速）
function loadEventsByN(P, wantNs) {
  const out = new Map();
  const npos = readJSON(P.npos, null);
  if (!fs.existsSync(P.events)) return out;

  // 有偏移表就走偏移（快），没有就退化成全扫（慢但正确）
  if (npos && Array.isArray(npos.list)) {
    const fd = fs.openSync(P.events, 'r');
    const buf = Buffer.alloc(65536);
    try {
      for (const n of wantNs) {
        const off = npos.list[n - 1];
        if (typeof off !== 'number') continue;
        const got = fs.readSync(fd, buf, 0, buf.length, off);
        if (!got) continue;
        const nl = buf.subarray(0, got).indexOf(10);
        const line = buf.subarray(0, nl < 0 ? got : nl).toString('utf8');
        try { out.set(n, JSON.parse(line)); } catch { }
      }
    } finally { fs.closeSync(fd); }
    return out;
  }

  const text = fs.readFileSync(P.events, 'utf8');
  const re = /^\{"n":(\d+),/;
  for (const line of text.split('\n')) {
    if (!line) continue;
    const m = re.exec(line);
    if (!m) continue;
    const n = +m[1];
    if (!wantNs.includes(n)) continue;
    try { out.set(n, JSON.parse(line)); } catch { }
  }
  return out;
}

// 只取最后几条（兜底用）
function loadLastEvents(P, k) {
  if (!fs.existsSync(P.events)) return [];
  const text = fs.readFileSync(P.events, 'utf8');
  const lines = text.split('\n').filter(Boolean).slice(-k);
  const out = [];
  for (const l of lines) { try { out.push(JSON.parse(l)); } catch { } }
  return out;
}

function totalEvents(P) {
  const npos = readJSON(P.npos, null);
  if (npos && Array.isArray(npos.list)) return npos.list.length;
  if (!fs.existsSync(P.events)) return 0;
  const text = fs.readFileSync(P.events, 'utf8');
  let c = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) c++;
  return c;
}

function recall(P, query, k = 5, deep = false) {
  const total = totalEvents(P);
  if (!total) return { results: [], degraded: true, scanned: 0 };
  const index = decodeIndex(fs.existsSync(P.index) ? fs.readFileSync(P.index, 'utf8') : '');
  const state = readJSON(P.state, { items: {} }).items;

  const qt = [...new Set(tokens(query))].filter((t) => !STOP.has(t));
  const qm = moods(query).map((m) => '#' + m);

  const hits = new Map();
  for (const t of [...qt, ...qm]) {
    for (const n of index.get(t) || []) hits.set(n, (hits.get(n) || 0) + 1);
  }

  let cand = [...hits.entries()].filter(([n]) => deep || !(state[String(n)]?.cold));
  const scanned = cand.length;
  let degraded = false;
  let byN;

  if (!cand.length) {
    degraded = true;
    const last = loadLastEvents(P, Math.max(k * 3, 9)).filter((e) => deep || !(state[String(e.n)]?.cold));
    cand = last.map((e) => [e.n, 0]);
    byN = new Map(last.map((e) => [e.n, e]));
  } else {
    byN = loadEventsByN(P, cand.map(([n]) => n));
  }

  const results = cand.map(([n, hit]) => {
    const ev = byN.get(n);
    if (!ev) return null;
    const st = state[String(n)] || { s: START_SCORE, refs: 0, cold: false };
    const lenPen = 1 / (1 + Math.log10(1 + (ev.text.length || 1)));
    return {
      n, score: +(hit * (0.6 + lenPen * 0.4) + st.s * 0.02).toFixed(3),
      at: ev.at, who: ev.who, text: ev.text,
      mood: moods(ev.text), cold: !!st.cold,
    };
  });
  const ok = results.filter(Boolean);
  ok.sort((a, b) => b.score - a.score);
  return { results: ok.slice(0, k), degraded, scanned };
}

function touch(P, ns) {
  const state = readJSON(P.state, { items: {} });
  const now = new Date().toISOString();
  for (const n of ns) {
    const s = state.items[String(n)];
    if (!s) continue;
    s.refs = (s.refs || 0) + 1;
    s.lastRefAt = now;
    s.s = Math.min(50, (s.s || 0) + 1.5);
    if (s.cold && s.s > 3) s.cold = false;
  }
  writeJSON(P.state, state);
}

// ── 命令 ────────────────────────────────────────────────
const arg = (argv, k, d = '') => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

function cmdInit(argv) {
  const P = pathsOf(argv);
  ensure(P.root);
  if (!fs.existsSync(P.events)) fs.writeFileSync(P.events, '');
  const r = rebuild(P);
  console.log('初始化好了：' + P.root + '（' + r.events + ' 条）');
}

function appendEvents(P, recs, session) {
  const evs = loadEvents(P);
  // 2026-12-05：原来是 Math.max(...evs.map(...)) —— 一次来 3 万多条时
  // 会把 3 万多个参数展开，直接 RangeError: Maximum call stack size exceeded。
  // 改成循环取最大：不展开，多少条都不爆。
  let n = 0;
  for (const e of evs) { const v = e.n || 0; if (v > n) n = v; }
  let prev = evs.length ? evs[evs.length - 1].n : null;
  // 2026-12-23：同一来源（session+seq+role+text）只入一次；重试/断点恢复不重复入库。
  // 必须带 text：同一条 assistant message 可能含多条动作。旧记录没 seq，不参与判重。
  const seen = new Set();
  for (const e of evs) if (e.session !== undefined && Number.isFinite(e.seq) && e.role) seen.add(JSON.stringify([e.session, e.seq, e.role, e.text]));
  const buf = [];
  for (const r of recs) {
    const who = r.who, text = String(r.text ?? ''); // 2026-12-23：原文不 trim（判空用 text.trim）
    if (!who || !text.trim()) continue;
    const dkey = Number.isFinite(r.seq) ? JSON.stringify([session, r.seq, r.role || '', text]) : null;
    if (dkey && seen.has(dkey)) continue;
    n++;
    const rec = { n, at: r.at || new Date().toISOString(), who, text, prev, session };
    if (r.role) rec.role = r.role;     // 2026-12-20: 新事件带 role（旧事件没有也能读）
    if (r.sourceKind) rec.sourceKind = r.sourceKind; // 2026-12-23: 谁说的（user / plugin:yearring / heartbeat / ...）
    if (typeof r.seq === 'number') rec.seq = r.seq; // 2026-12-23: 宿主原事件序号，便于回到原文
    if (dkey) seen.add(dkey);
    buf.push(JSON.stringify(rec));
    prev = n;
  }
  if (buf.length) { ensure(P.root); fs.appendFileSync(P.events, buf.join('\n') + '\n'); }
  return buf.length;
}

function cmdSay(argv) {
  const P = pathsOf(argv);
  const text = arg(argv, 'text');
  if (!text) { console.error('缺少 --text'); process.exit(2); }
  const added = appendEvents(P, [{ who: arg(argv, 'who', '未知'), text, at: arg(argv, 'at') || undefined }], arg(argv, 'session', 'cli'));
  rebuild(P);
  console.log('存了 ' + added + ' 条｜' + arg(argv, 'who', '未知') + '：' + text.slice(0, 30));
}

function cmdIngest(argv) {
  const P = pathsOf(argv);
  const file = arg(argv, 'file');
  if (!file || !fs.existsSync(file)) { console.error('缺少 --file'); process.exit(2); }
  const session = arg(argv, 'session', path.basename(file).replace(/\.jsonl$/, ''));
  const recs = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const who = o.who || o.role;
    const text = o.text !== undefined ? String(o.text) : String(o.content || ''); // 2026-12-23：原文不 trim
    if (!who || !text.trim() || who === 'system' || who === 'tool') continue;
    recs.push({ who, text, at: o.at, role: o.role, sourceKind: o.sourceKind, seq: o.seq }); // 2026-12-23: 别在 ingest 门口丢掉来源与原始序号
  }
  const added = appendEvents(P, recs, session);
  const r = rebuild(P);
  console.log(`导入 ${added} 条（共 ${r.events} 条，索引 ${r.tokens} 词，B 关系 ${r.B} 对）`);
}

function cmdRecall(argv) {
  const P = pathsOf(argv);
  const q = arg(argv, 'query');
  const k = parseInt(arg(argv, 'k', '5'), 10) || 5;
  const deep = argv.includes('--deep');
  const t0 = Date.now();
  const r = recall(P, q, k, deep);
  const ms = Date.now() - t0;
  console.log(`查「${q}」${deep ? '（含冷盘）' : ''} → 候选 ${r.scanned} 条，${ms}ms`);
  if (r.degraded) console.log('（没有命中，下面是最近的）');
  for (const x of r.results) {
    console.log(`\n[${x.score}] #${x.n} ${x.at.slice(0, 16)} ${x.who}${x.cold ? ' 〔冷〕' : ''}`);
    console.log('  ' + x.text.slice(0, 120));
    if (x.mood.length) console.log('  情绪: ' + x.mood.join('、'));
  }
  if (!r.results.length) console.log('没有找到。');
  if (argv.includes('--touch')) { touch(P, r.results.map((x) => x.n)); console.log('\n（记住了：这几条被想起过）'); }
}

function cmdDecay(argv) {
  const P = pathsOf(argv);
  const state = readJSON(P.state, { version: 2, lastDecay: today(), items: {} });
  const di = argv.indexOf('--days');
  const explicit = di >= 0 ? Math.max(0, parseInt(argv[di + 1], 10) || 0) : 0;
  const days = explicit || Math.max(0, Math.round((Date.parse(today()) - Date.parse(state.lastDecay)) / 86400000));
  if (days === 0) { console.log('今天已经衰减过了（加 --days N）'); return; }
  let cold = 0;
  for (const [, s] of Object.entries(state.items)) {
    for (let i = 0; i < days; i++) { s.s -= 1; if (s.refs > 0) s.s += REF_BONUS; }
    s.s = Math.max(0, +s.s.toFixed(2));
    if (s.s <= 0 && !s.cold) { s.cold = true; cold++; }
  }
  state.lastDecay = today();
  writeJSON(P.state, state);
  console.log(`衰减 ${days} 天；这次转冷 ${cold} 条`);
}

function cmdWarm(argv) {
  const P = pathsOf(argv);
  const items = Object.values(readJSON(P.state, { items: {} }).items);
  const cold = items.filter((s) => s.cold).length;
  console.log(`共 ${items.length} 条：热 ${items.length - cold}，冷 ${cold}`);
}

function cmdStats(argv) {
  const P = pathsOf(argv);
  const events = loadEvents(P);
  const items = Object.values(readJSON(P.state, { items: {} }).items);
  const cold = items.filter((s) => s.cold).length;
  const total = sizeOf(P.events) + sizeOf(P.index) + sizeOf(P.state) + sizeOf(P.links);
  console.log('事件      ' + events.length + ' 条（热 ' + (events.length - cold) + ' / 冷 ' + cold + '）');
  console.log('events    ' + fmt(sizeOf(P.events)) + '   原文，只追加');
  console.log('index     ' + fmt(sizeOf(P.index)) + '   倒排（差分+36进制），可重算');
  console.log('state     ' + fmt(sizeOf(P.state)) + '   分数/冷热，不可重算');
  console.log('links     ' + fmt(sizeOf(P.links)) + '   B 关联，可重算');
  console.log('合计      ' + fmt(total));
  if (events.length) {
    console.log('时间跨度  ' + events[0].at.slice(0, 10) + ' → ' + events[events.length - 1].at.slice(0, 10));
    console.log('每条开销  ' + Math.round(total / events.length) + ' 字节');
  }
}

function cmdRebuild(argv) {
  const P = pathsOf(argv);
  const r = rebuild(P);
  console.log(`重算完了：${r.events} 条 → 索引 ${r.tokens} 词，B 关系 ${r.B} 对`);
}

// ── 入口 ────────────────────────────────────────────────
const argv = process.argv.slice(2);
const KNOWN = ['init', 'say', 'ingest', 'recall', 'decay', 'warm', 'stats', 'rebuild'];
const cmd = argv.find((a) => KNOWN.includes(a));

if (!cmd) {
  console.log(`mem-lab2
  init | say --who --text | ingest --file | recall --query [--k N] [--deep] [--touch]
  decay [--days N] | warm | stats | rebuild
  都可加 --root <目录>`);
} else {
  ({ init: cmdInit, say: cmdSay, ingest: cmdIngest, recall: cmdRecall, decay: cmdDecay, warm: cmdWarm, stats: cmdStats, rebuild: cmdRebuild })[cmd](argv);
}
