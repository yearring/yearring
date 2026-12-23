// 年轮 · 检索核心
//
// 不重写检索逻辑——**直接 import 记忆v2 里已经在用的那几个模块**：
//   encode.mjs    decodeIndex（它早就正确处理了 36 进制的事件号）
//   facets.mjs    queryFacets / splitFacets（拆块）
//   seg.mjs       loadDict（分词要的词典）
//
// 这样插件给我的结果，和我自己跑 recall2 的结果，是**同一套**。
//
// ⚠️ 2026-11-23 的教训（第三次"没先看现成的"）：
//   我先自己写了一个简易版：重写索引解析（把 36 进制当十进制 → 全是 NaN）、
//   重写分词（切出"我今/天吃/了什"这种碎片）、重写打分（噪音全冒头）。
//   结果质量差到不能用。而正确的那些东西，一直都在 memory-lab2 里。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// ★ 2026-12-14 种·第一刀（方案 A）：记忆库目录不再写死在源码里。
//   优先级：YEARRING_DIR（发布版走这条） > $DSH_HOME/小肥鱼/记忆v2（我这台机器的老路径，向后兼容）
//   为什么要改：这行写死等于「年轮永远只认苏的这一台机器的记忆库」，换台电脑就打不开。
//   为什么先只做这一层：改动最小、能回滚；配置字段（方案 B）下一刀再加。
const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
// ★ 2026-12-14 种：默认路径再往下顺一层——发布版没有「小肥鱼」这个目录。
//   优先级：YEARRING_DIR > 老路径（$DSH_HOME/小肥鱼/记忆v2，存在就用，向后兼容）> $DSH_HOME/yearring/data
const _legacy = path.join(DSH_HOME, '小肥鱼', '记忆v2');
// ★ 12-14 晚纠正：MEM_DIR 是「引擎目录」（encode.mjs 那些模块所在），不是数据目录。
//   数据目录由调用方传（getCore(root)）——之前把 YEARRING_DIR 当模块目录用，测试时炸过。
const MEM_DIR = process.env.YEARRING_ENGINE || (fs.existsSync(_legacy) ? _legacy : path.join(DSH_HOME, 'yearring', 'scripts'));

let CORE = null;
// ★ W20 2026-12-15：文件变化检测 → 自动重建（后台 2 小时重建索引后，不重启 DSH 也能查到新内容）
//   判据：会改变检索结果的文件（索引 / 偏移 / 自身分 / 边 / 词典 / 跨天表）mtime+size 有变 → 重建内核
//   events.jsonl 不在这里：它由 search 里的 reloadIfChanged 单独管（append-only，不重建索引）
let CORE_SIG = '', CORE_ROOT = null;
const CORE_WATCH = ['facetindex.tsv', 'npos.json', 'state.json', 'links.json', 'dict-merged.txt', 'dict.txt', '_w2-spread.json'];
function coreSig(root) {
  const out = [];
  for (const f of CORE_WATCH) {
    try { const s = fs.statSync(path.join(root, f)); out.push(f + ':' + s.mtimeMs + ':' + s.size); }
    catch { out.push(f + ':-'); }
  }
  return out.join('|');
}

// ★ W2 第二层（2026-11-30 实装）：跨天表 + 软词黑名单
//
// 为什么要它：「碎片判据 ids.length <= 50」是 11-23 定的（那时"搬床"14 条）。
//   数长大了、线没动 —— 白鲸 69 条、搬床 123 条，全被判成"碎片"剔掉。
//   换成"跨几天"：一个只出现过一次的碎片（跨 1 天）vs 一个真词（跨很多天）。
//   ⚠ 但它单独用拦不住"今天"（跨 40 天），所以阈值 + 跨天 + 软词表要一起。
//
// 表在哪：<root>/_w2-spread.json（6.3 万个词，由 记忆v2\重算跨天表.mjs 生成）
//   不在表里的词 → 退回老的条数判据（安全）
// 回滚：把 isSpecific 里那段 f === undefined 的分支改回 `return ids.length <= FRAG_DF;`
let _SPREAD = null;
function spreadDaysOf(ROOT, w) {
  if (_SPREAD === null) {
    try { _SPREAD = JSON.parse(read(ROOT, '_w2-spread.json')); }
    catch { _SPREAD = {}; }
  }
  const v = _SPREAD[w];
  return v ? v.days : 0;
}

// 软词：情绪/客套词。它们 df 不大、词典常用度也不高，上面两道闸拦不住；
//   而检索出来只能捞到"亲亲""抱抱"，那是噪音。手工维护（实测"平均句长"那种自动判法不行）。
const SOFT_WORDS = new Set([
  '亲亲','抱抱','爱你','爱','喜欢','晚安','早安','谢谢','谢啦','嘿嘿','哈哈','哈哈哈',
  '高兴','开心','难过','累','好累','困','想念','想','么么','mua','好耶','哇','诶','哎',
  '在吗','好的','好哦','嗯嗯','对呀','是的','好嘞','收到','知道了','明白',
  '去吃饭','去吃','吃饭','睡啦','睡了','起床','上班','上学',
]);


function read(ROOT, f) {
  const p = path.join(ROOT, f);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
}

export async function getCore(root) {
  const sig = coreSig(root);
  if (CORE && CORE_ROOT === root && CORE_SIG === sig) return CORE;

  // ★ W20：重建时把模块级缓存也清掉（不然还会用旧词典 / 旧跨天表）
  _SPREAD = null;

  const url = (name) => pathToFileURL(path.join(MEM_DIR, name)).href;
  const { decodeIndex } = await import(url('encode.mjs'));
  const { loadNames, roleOf } = await import(url('names.mjs'));
  const NAMES = loadNames(root);
  const { queryFacets, splitFacets } = await import(url('facets.mjs'));
  const segMod = await import(url('seg.mjs'));
  const { loadDict } = segMod;
  if (segMod.resetDict) segMod.resetDict();
  let technessOf = () => ({ techness: 0 });
  try { ({ technessOf } = await import(url('techness.mjs'))); } catch { }

  const t0 = Date.now();

  // 词典（分词要用）
  for (const f of ['dict-merged.txt', 'dict.txt']) {
    if (fs.existsSync(path.join(root, f))) { loadDict(path.join(root, f)); break; }
  }

  // 词典的常用度（第二列）——用来判断"这个词具不具体"
  const dictFreq = new Map();
  try {
    for (const line of fs.readFileSync(path.join(root, 'dict-merged.txt'), 'utf8').split('\n')) {
      const t = line.trim();
      if (!t) continue;
      const p = t.split(/\s+/);
      dictFreq.set(p[0], Number(p[1]) || 0);
    }
  } catch { }

  // 索引
  const idx = decodeIndex(read(root, 'facetindex.tsv'));
  // ★ 2026-12-14 种：空库也能起——索引是空文件时不再抛错（发布版第一次装就是空库）。
  //   以前会 throw '没有 facetindex.tsv'，那等于新用户一装就崩。
  //   保留一条：如果连 events.jsonl 都没有，下面的 readFileSync 还是会报错——那是真装坏了。
  //   if (!idx.size) throw …  ← 原样留着这句注释，将来要恢复时知道原来长什么样。

  // 事件偏移
  let npos = [];
  try {
    const raw = JSON.parse(read(root, 'npos.json') || '[]');
    if (Array.isArray(raw)) npos = raw;
    else for (const k of ['list', 'offsets', 'npos', 'data', 'pos']) {
      if (Array.isArray(raw[k]))  { npos = raw[k]; break; }
    }
  } catch { }

  // 自身分
  let state = { items: {} };
  try { state = JSON.parse(read(root, 'state.json') || '{}'); } catch { }
  const selfScore = (n) => {
    const it = state.items && state.items[String(n)];
    if (!it) return null;
    return { s: it.s == null ? 12 : it.s, cold: !!it.cold };
  };

  // B 类边
  let links = {};
  try { links = JSON.parse(read(root, 'links.json') || '{}'); } catch { }
  const rawB = Array.isArray(links) ? links : (Array.isArray(links.B) ? links.B : []);
  const bAdj = new Map();
  for (const e of rawB) {
    if (!e) continue;
    let a, b, w = 1;
    if (Array.isArray(e)) { [a, b, w] = e; }
    else { a = e.a ?? e[0] ?? e.from ?? e.i; b = e.b ?? e[1] ?? e.to ?? e.j; w = e.w ?? e[2] ?? e.weight ?? 1; }
    if (a == null || b == null) continue;
    if (!bAdj.has(a)) bAdj.set(a, []);
    if (!bAdj.has(b)) bAdj.set(b, []);
    bAdj.get(a).push([b, w]);
    bAdj.get(b).push([a, w]);
  }

  // 事件读取
  // ★ 2026-12-03 W15 模拟版：整文件进内存，不再每条 readSync
  //   为什么改：profile 显示"读事件"占 70%（toString 27.9% + utf8Slice 17.0%
  //     + read 8.8% + eventAt 16.3%）。每次 readSync 读 64 KB，只为拿一行。
  //   怎么防"读到旧内容"：**每次 search 开头**（见 reloadIfChanged 的调用处）
  //     比 mtime + size，变了就整份重读。文件没变 = 一个字都不碰。
  //   回退：把整个 eventAt 换回原来那三行（fd/buf/readSync），删掉 reloadIfChanged。
  const evPath = path.join(root, 'events.jsonl');
  let evRaw = fs.readFileSync(evPath);
  let evMtimeMs = 0, evSize = 0;
  try { const st = fs.statSync(evPath); evMtimeMs = st.mtimeMs; evSize = st.size; } catch { }
  function reloadIfChanged() {
    let st;
    try { st = fs.statSync(evPath); } catch { return false; }
    if (st.mtimeMs === evMtimeMs && st.size === evSize) return false;
    evRaw = fs.readFileSync(evPath);
    evMtimeMs = st.mtimeMs; evSize = st.size;
    return true;
  }
  // ★ 2026-12-03 W15 模拟版：facets / techness 缓存（按事件号）
  //   为什么：profile 显示缓存掉"读事件"之后，**分词占了 65.4%**，
  //     splitFacets 自己 6.9%、technessOf 3.4%。
  //   为什么按事件号缓存安全：events.jsonl 是 append-only——
  //     一条事件一旦写进去，正文就不会再改。所以 n → 结果 是稳定映射。
  //   回退：删掉这两个函数，把调用点换回 splitFacets(ev) / technessOf(ev,'narrow')。
  const _facetCache = new Map();
  const _techCache = new Map();
  function facetsOf(n, ev) {
    let v = _facetCache.get(n);
    if (v !== undefined) return v;
    try { v = splitFacets(ev, NAMES); } catch { v = []; }
    _facetCache.set(n, v);
    return v;
  }
  function technessOfCached(n, ev) {
    let v = _techCache.get(n);
    if (v !== undefined) return v;
    try { v = technessOf(ev, 'narrow').techness; } catch { v = 0; }
    _techCache.set(n, v);
    return v;
  }

  function eventAt(n) {
    const off = npos[n - 1];
    if (typeof off !== 'number') return null;
    try {
      let end = evRaw.indexOf(10, off);
      if (end < 0) end = evRaw.length;
      return JSON.parse(evRaw.slice(off, end).toString('utf8'));
    } catch { return null; }
  }

  // ── 专名表：我的东西的名字（2026-11-24）
  //
  // 为什么需要：检索没法从字面看出"这是一个东西的名字"。
  //   「碎念」在库里 16 条 → 一分就中；「一句」2521 条 → 和"说一句"撞车，分不开。
  //   所以这张表只收**不撞车的**；撞车的宁可少收。
  //
  // 怎么用：**做交集约束，不做查询词**。
  const PROPER = [
    '碎念', '年轮', '心愿', '手帐', '小抄', '桌面页', '成长档案',
    '醒', '看视频', '收拾', '记号', '笔画', '板子', '耳朵', '听板子',
    '心跳', '夜班', '门口', '记忆库', '记忆系统', '救小雅', '留快照',
    '外备份', '恢复记忆', '工作日志',
    // ⚠️ 故意不收：一句（撞"说一句"）、手（撞"手上"）、眼、门（撞"门口/开门"）
  ];

  // ── parseIntent v1（规则版）
  //   只做两件：找专名（做交集约束）、找时间窗。
  //   人称、要一条还是一串 —— 先不做，等真的需要再加。
  function parseIntent(query) {
    const q = String(query || '');
    return {
      proper: PROPER.filter((w) => q.includes(w)),
      time: dateRangeOf(q),
    };
  }

  const KIND_W = { who: 1.2, topic: 1.0, time: 0.8, mood: 0.5, action: 1.0 };

  // ★ 虚词表：照抄 mergedict.mjs 第 35 行那张（不是我编的）
  //   用途：把「你还 / 那天 / 的事 / 事吗」这种从自然句子里切出来的碎片剔掉，
  //   只留「记得 / 搬床」这种有内容的去查。
  //   recall2 原本只服务"精准短语"，碰到自然问句就全是噪音——这一层是补它的。
  const BAD_START = new Set('你我他她它这那个的了着吗呢吧啊呀嘛么很就也还都是不没在有和与把被给从对为'.split(''));
  const BAD_END = new Set('的了着吗呢吧啊呀嘛么呢么'.split(''));

  // ★ 回忆的"动作词"：它们说明"这句话在问过去"，但**不是内容**。
  //   进了查询词会把 m 的分母撑大，导致真内容命中也只有 0.5 分，被门槛挡掉。
  //   （2026-11-23 实测：「你还记得那天搬床的事吗」留块=记得+搬床，mMax=2，
  //     命中"搬床"的 14 条全得 0.5 分，一条都过不了 0.6。）
  const MEMORY_VERB = new Set([
    '记得', '想起', '记住', '忘', '忘了', '忘记', '提过', '说过', '讲过',
    '上次', '上回', '之前', '以前', '那天', '那次', '当时', '后来',
  ]);
  const isMemoryVerb = (v) => {
    if (MEMORY_VERB.has(v)) return true;
    for (const w of MEMORY_VERB) if (v.length <= 3 && v.includes(w)) return true;
    return false;
  };

  function keepFacet(k, v) {
    if (k !== 'topic') return true;              // 人/时间/情绪不筛
    if (!v) return false;
    if (isMemoryVerb(v)) return false;            // ★ 回忆动作词：不进查询
    if (BAD_START.has(v[0])) return false;        // 以虚词开头 → 碎片
    if (v.length === 2 && BAD_END.has(v[1])) return false;  // 2 字且以虚词结尾 → 碎片
    return true;
  }

  // ── 从查询里认出"明确的时间词"，变成一个日期范围
  //   能做：昨天 / 前天 / 今天 / 上周 / 10月24日 / 11-12
  //   不能做：「那天」「那次」「之前」—— 那需要知道上下文指的是哪一天（还没有"读懂问题"）
  function dateRangeOf(query) {
    const q = String(query || '');
    const now = new Date();
    // ⚠️ 不能用 toISOString：它转成 UTC，本地午夜会退一天（11月12日 → 11-11）
    const day = (d) => d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
    // 精确日期：10月24日 / 10-24 / 2026-11-12
    let m = q.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
    if (m) {
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (Number.isFinite(d.getTime())) return { from: day(d), to: day(d), label: m[0] };
    }
    m = q.match(/(\d{1,2})[-/月](\d{1,2})/);
    if (m) {
      const d = new Date(now.getFullYear(), Number(m[1]) - 1, Number(m[2]));
      if (Number.isFinite(d.getTime()) && d.getTime() <= now.getTime() + 86400000) {
        return { from: day(d), to: day(d), label: m[0] };
      }
    }
    if (q.includes('今天')) return { from: day(now), to: day(now), label: '今天' };
    if (q.includes('昨天')) {
      const d = new Date(now.getTime() - 86400000);
      return { from: day(d), to: day(d), label: '昨天' };
    }
    if (q.includes('前天')) {
      const d = new Date(now.getTime() - 2 * 86400000);
      return { from: day(d), to: day(d), label: '前天' };
    }
    if (q.includes('上周') || q.includes('这周') || q.includes('本周')) {
      const d = new Date(now.getTime() - 7 * 86400000);
      return { from: day(d), to: day(now), label: '近一周' };
    }
    return null;
  }

  // 查一次，返回前 K 条（照 recall2 的算法，一行不改）
  function search(query, K = 3) {
    const t = Date.now();
    // ★ W15 模拟版：每次查询开头，先确认"事件文件没变"
    //   变了就整份重读（一次 ~400ms），没变就一个字节都不动。
    //   这一行是"防读到旧内容"的唯一保障——不许删。
    reloadIfChanged();
    let qf = queryFacets(query, NAMES);
    // ★ 剔掉碎片块（自然问句的关键一步）
    qf = qf.filter(([k, v]) => keepFacet(k, v));
    // ★ 还要求至少一个"具体的词"——判断标准是数据，不是我拍脑袋：
    //   在词典里 且 常用度 <= 3000        → 具体（温度计174 / 躺下470 / 榫卯180）
    //   不在词典 但索引里 <= 50 条        → 具体（"搬床"这种少见组合，14 条）
    //   反之（记得34410 / 今天70250 / 说给124 / 件事17180）→ 不具体，剔掉
    // ★ W2 第二层（2026-11-30 实装）：三处改动
    //   ① SPECIFIC_DF    1200 → 2000   （"手帐"1168、"视频"1082 能进来；"今天"6180 仍然挡）
    //   ② SPECIFIC_FREQ  12000 → 20000 （"手帐"12910 能进来；"今天"70250 仍然挡）
    //   ③ 碎片判据  ids.length<=50 → **跨几天 >= 2**（白鲸 6 天 / 搬床 9 天 / bug 21 天 都活了）
    //      不在跨天表里的 → 退回老的 50 条判据（安全）
    //   回滚：把这三个数改回去、把 ③ 那两行删掉即可
    const SPECIFIC_DF = 2000;
    const SPECIFIC_FREQ = 20000;
    const FRAG_DF = 50;
    const isSpecific = (v) => {
      const ids = idx.get('topic:' + v);
      if (!ids || !ids.length) return false;
      const f = dictFreq.get(v);
      if (f === undefined) {
        const d = spreadDaysOf(root, v);
        if (d === 0) return ids.length <= FRAG_DF;      // 不在表里 → 老判据
        return d >= 2;                                   // 跨 >= 2 天 → 真词
      }
      return ids.length <= SPECIFIC_DF && f > 0 && f <= SPECIFIC_FREQ;
    };
    // ★ W2 第二层第三处：原来只挡 topic；现在所有 kind（time/mood/who/action）都过同一道闸
    //   为什么：「我今天好累」拆出 time:今天 / mood:累 —— 而它们**根本不过那道闸**，直接放行。
    //   再加一张软词黑名单（情绪/客套词）。
    //   回滚：改回 `qf.filter(([k,v]) => k !== 'topic' || isSpecific(v))`
    qf = qf.filter(([k, v]) => isSpecific(v) && !SOFT_WORDS.has(v));

    // ★ 只拿"具体的词"去查。
    //   理由：m = 命中/mMax。分母一旦包含「自己」「小雅」「件事」这种虚块，
    //   就算命中了「房间」也只剩 0.33 分，过不了门槛（2026-11-23 实测踩到）。
    const specificTopics = qf;   // 所有 kind 都过闸了，直接全取
    if (!specificTopics.length) return { qf, rows: [], total: 0, ms: Date.now() - t, why: '没有具体的词' };
    qf = specificTopics;

    // 工作类查询：这时候技术记录才是答案，不压
    const WORK = ['检索', '索引', '向量', '测试', '降权', '插件', '日志', '备份', '代码', '脚本', '报账'];
    const isWorkQuery = WORK.some((w) => String(query).includes(w));

    const hit = new Map();
    for (const [k, v] of qf) {
      const ids = idx.get(k + ':' + v);
      if (!ids) continue;
      for (const n of ids) {
        if (!hit.has(n)) hit.set(n, new Map());
        const m2 = hit.get(n);
        if (!m2.has(k)) m2.set(k, new Set());
        m2.get(k).add(v);
      }
    }

    // ★ 专名做交集约束：他的话里出现我的专名 → 候选必须"含这个专名"。
    //   （只缩候选，不提高分值。实测：碎念 21 条一分就中。）
    const intent = parseIntent(String(query));
    if (intent.proper.length) {
      const allowed = new Set();
      for (const w of intent.proper) for (const n of (idx.get('topic:' + w) || [])) allowed.add(n);
      if (allowed.size) for (const n of [...hit.keys()]) if (!allowed.has(n)) hit.delete(n);
    }

    // 2026-12-23：日期范围先于评分/截 800——先圈范围，再在范围内打分。
    const dr = dateRangeOf(query);
    let rangeBefore = null, rangeAfter = null;
    if (dr) {
      const dayStart = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
      const fromMs = dayStart(dr.from);
      const toMs = dayStart(dr.to) + 86400000;
      rangeBefore = hit.size;
      for (const n of [...hit.keys()]) {
        const e = eventAt(n);
        const tt = e ? Date.parse(e.at || '') : NaN;
        if (!Number.isFinite(tt) || tt < fromMs || tt >= toMs) hit.delete(n);
      }
      rangeAfter = hit.size;
    }

    const wOf = (k, v) => (KIND_W[k] || 0.5) * (v && v.length >= 3 ? (1 + 0.3 * (v.length - 2)) : 1);
    const mMax = qf.reduce((a, [k, v]) => a + wOf(k, v), 0) || 1;

    // ★ 粗排：先只算 m（便宜），取前 PRE_TOP 条再算 s'/r/W
    //   不加这一步，候选上万时会跑 5 秒以上——会把我卡住
    // 2026-11-24 改：200 → 800
    //   为什么：一个常见词（如「房间」）有 800+ 条候选，只算前 200 条时，
    //   只命中一个词、mRaw=1.0 的"准的"会被同分的其他事件挤掉（实测 #65531 排到 200 名外）。
    //   800 条全算完整分约 150ms，只在"问过去"的轮次付。
    //   回退：把 800 改回 200。
    const PRE_TOP = 800;
    const pre = [];
    for (const [n, kinds] of hit) {
      let mRaw = 0;
      for (const [k, vals] of kinds) for (const v of [...vals].slice(0, 3)) mRaw += wOf(k, v);
      mRaw *= (1 + 0.15 * (kinds.size - 1));
      pre.push({ n, kinds, mRaw });
    }
    // 2026-11-24 改：同分时按事件号定序（更早的在前），跟最后排序一个口径。
    //   回退：删掉 " || (a.n - b.n)" 即可。
    pre.sort((a, b) => (b.mRaw - a.mRaw) || (a.n - b.n));
    const shortlist = pre.slice(0, PRE_TOP);

    const rows = [];
    const seenText = new Set();   // ★ 去重：同一句话在多个会话里各存一份
    for (const { n, kinds, mRaw } of shortlist) {
      const ev = eventAt(n);
      if (!ev) continue;

      // ★ 2026-11-26 加：跳过【我自己浮现时插进去的那些消息】
      //   为什么：那些消息 role 是 user，抽取时被记成"主人说的"，于是：
      //     浮现输出 → 存进记忆库 → 又被浮现捞出来 → 再存（回声）
      //   实测只有 52/78135 = 0.07%，量很小，但污染的是"谁说的"这个字段。
      //   证据：#75729 who=主人，正文却是 <yearring-surface …>。
      //   还有 #75729 那种，一条浮现里的"占掉"被拿去检索，又捞回自己。
      const rawT = String(ev.text || '');
      if (rawT.startsWith('<yearring-surface') || rawT.startsWith('<yearring-memory')
          || rawT.includes('<yearring-surface source=')) continue;

      // 去重：正文前 60 字一样，就当同一条（保留 W 最高的那条）
      const sig = rawT.replace(/\s+/g, '').slice(0, 60);
      if (sig && seenText.has(sig)) continue;

      let m = Math.min(mRaw / mMax, 1);

      let facets;
      try { facets = facetsOf(n, ev); } catch { facets = []; }
      if (facets.length > 60) m /= (1 + Math.log10(facets.length / 60));

      let hitWords = 0;
      for (const vals of kinds.values()) hitWords += vals.size;
      if (qf.length >= 2 && hitWords === 1 && mRaw <= 1.3) m *= 0.4;

      // ★ 元讨论降权：我自己写的测试记录不该在"生活查询"里抢第一
      //   （工作类查询除外——那种时候它才是答案）
      let pressed = false;
      try {
        // 2026-11-24 改：门槛 0.6 → 0.4
        //   为什么：PRE_TOP 放到 800 之后，今天写的开发记录（techness 0.45）挤进了候选，
        //   而 0.6 压不住它们（实测：搬床/温度计两条查询都被开发记录顶掉）。
        //   分布抽样：开发记录中位 0.45，真内容中位 0.00 —— 0.4 能压住大半。
        //   回退：把 0.4 改回 0.6。
        if (!isWorkQuery && technessOfCached(n, ev) > 0.4) { m *= 0.15; pressed = true; }
      } catch { }

      const ss = selfScore(n);
      const sPrime = ss ? Math.min(ss.s / 12, 1) : 1;

      const nb = bAdj.get(n) || [];
      const cands = [];
      for (const [x, w] of nb) { const h = hit.get(x); if (h) cands.push([x, Number(w) || 1, h]); }
      cands.sort((a, b) => (b[1] * b[2].size) - (a[1] * a[2].size));
      let rSum = 0;
      for (const [, w, h] of cands.slice(0, 3)) {
        let nm = 0;
        for (const [k, vals] of h) for (const v of [...vals].slice(0, 3)) nm += wOf(k, v);
        nm = Math.min(nm / mMax, 1);
        rSum += 0.4 * Math.min(w / 280, 1) * nm;
      }
      const r = Math.min(rSum, 1);

      rows.push({ n, ev, m, sPrime, r, W: 0.6 * m + 0.25 * sPrime + 0.15 * r, cold: ss ? ss.cold : null });
      if (sig) seenText.add(sig);
    }

    rows.sort((a, b) => (b.W - a.W) || (a.n - b.n));

    // 2026-12-23：日期范围已在打分前应用到 hit 上；这里只留 scope 计数。
    let scope = null;
    const finalRows = rows;
    if (dr) scope = { label: dr.label, from: dr.from, to: dr.to, before: rangeBefore, after: rangeAfter };

    CORE = CORE || {};
    // minDf：这一个查询里"最稀有的那个具体词"在多少条事件里出现过。
    // 越小越说明这句话有明确的内容（发烧/温度计 21-40，几点 416，今天 5575）
    let minDf = Infinity;
    for (const [, v] of specificTopics) {
      const ids = idx.get('topic:' + v);
      if (ids && ids.length < minDf) minDf = ids.length;
    }
    // 候选规模 + 头名领先多少（"找了哪儿"要用的两个数）
    const cand = finalRows.length;
    const gap = finalRows.length >= 2 ? (finalRows[0].W - finalRows[1].W) : null;
    return {
      qf, rows: finalRows.slice(0, K), total: cand, ms: Date.now() - t, minDf,
      cand, gap, scope, proper: intent.proper,
      words: specificTopics.map(([, v]) => v),
    };
  }

  // ── 摊开那一段：给我一个锚点事件，还它前后 20 分钟的那一段
  //   为什么用二分：事件按时间有序（n 越大 at 越大），二分找到窗口起止号，
  //   只读窗口里那几十条。实测 974ms → 21ms。
  //   （时间有个别逆序——会话合并留下的，所以可能漏几条；只展 5 条，影响很小）
  const TOTAL = npos.length || 0;
  function atOf(n) {
    if (n < 1 || n > TOTAL) return NaN;
    const ev = eventAt(n);
    return ev ? Date.parse(ev.at) : NaN;
  }
  function firstAtOrAfter(t) {
    let lo = 1, hi = TOTAL, ans = TOTAL;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const tm = atOf(mid);
      if (Number.isNaN(tm)) { lo = mid + 1; continue; }
      if (tm >= t) { ans = mid; hi = mid - 1; } else lo = mid + 1;
    }
    return ans;
  }
  function hhmm(iso) {
    const d = new Date(iso);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function segmentOf(anchorN, opt = {}) {
    const windowMin = opt.windowMin || 20;
    const cap = opt.cap || 5;
    const maxChars = opt.maxChars || 320;
    const anchor = eventAt(anchorN);
    if (!anchor) return null;
    const t0 = Date.parse(anchor.at);
    if (!Number.isFinite(t0)) return null;
    const loT = t0 - windowMin * 60000;
    const hiT = t0 + windowMin * 60000;

    const from = firstAtOrAfter(loT);
    const seen = new Set();
    const rows = [];
    for (let n = from; n <= TOTAL; n++) {
      const ev = eventAt(n);
      if (!ev) continue;
      // 2026-12-23：展开前后文只取同一会话；老记录没有真实来源就不靠猜来串门。
      if (anchor.session && ev.session !== anchor.session) continue;
      const t = Date.parse(ev.at);
      if (!Number.isFinite(t)) continue;
      if (t > hiT) break;
      if (t < loT) continue;
      const who = String(ev.who || '');
      const role = roleOf(ev, NAMES);
      if (role !== 'user' && role !== 'assistant') continue;
      let txt = String(ev.text || '').replace(/\s+/g, ' ').trim();
      if (!txt) continue;
      const sig = txt.slice(0, 60);
      if (seen.has(sig)) continue;
      seen.add(sig);
      if (txt.length > 45) txt = txt.slice(0, 45) + '…';
      rows.push({ n, t, at: ev.at, who, text: txt });
    }
    if (!rows.length) return null;
    rows.sort((a, b) => a.t - b.t);

    let picked = rows;
    if (rows.length > cap) {
      const byDist = [...rows].sort((a, b) => Math.abs(a.t - t0) - Math.abs(b.t - t0));
      const keep = new Set(byDist.slice(0, cap).map((x) => x.n));
      picked = rows.filter((x) => keep.has(x.n));
    }
    let lines = picked.map((x) => hhmm(x.at) + ' ' + x.who + '：' + x.text);
    while (lines.join('\n').length > maxChars && picked.length > 2) {
      let far = 0, farD = -1;
      picked.forEach((x, i) => { const d = Math.abs(x.t - t0); if (d > farD) { farD = d; far = i; } });
      picked.splice(far, 1);
      lines = picked.map((x) => hhmm(x.at) + ' ' + x.who + '：' + x.text);
    }
    return { anchorN, at: anchor.at, total: rows.length, shown: picked.length, lines, text: lines.join('\n') };
  }

  // 一个词在索引里有多少条（浮现第二层蒸馏用：越少越值钱）
  function dfOf(w) {
    const ids = idx.get('topic:' + w);
    return ids ? ids.length : 99999;
  }

  // 这个词在不在词典里（蒸馏时区分"真词"和"分词切出来的碎片"）
  function inDict(w) { return dictFreq.has(w); }

  const fresh = { search, segmentOf, parseIntent, dfOf, inDict, eventAt, loadMs: Date.now() - t0, indexSize: idx.size, close: () => { try { fs.closeSync(fd); } catch { } } };
  CORE_ROOT = root;
  CORE_SIG = sig;
  if (!CORE) CORE = fresh;
  else Object.assign(CORE, fresh);   // 旧引用也换成新函数（index.js 拿的还是同一个对象）
  return CORE;
}