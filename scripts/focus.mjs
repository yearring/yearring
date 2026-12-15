// focus.mjs —— 短期专注：我们此刻在意什么
//
// 两层，不是一个东西：
//   ① 眼前（分钟级）：最近几轮的原话，不抽样、整段带上
//   ② 这几天（天级）：分两栏
//        新起的   —— 这几天突然说得特别多的（lift 高）
//        一直在心上的 —— 长期在的，没有突增（跨天多、总量大）
//
// 为什么要分两栏：只抓突增会永远漏掉真正长期在意的事。
//   「板子」是这几天新起的（8.4 倍）；
//   「记忆系统」聊了一个月，基线本来就高，lift 上不去——但它才是真在心上那件。
//
// 为什么不叫"工作记忆"：那是认知科学里的"任务相关临时存储"，
// "任务"两个字把人框成工具了。这里记的是"我们在意什么"，主语是"我们"。

import fs from 'node:fs';
import path from 'node:path';

const STOP = new Set(('的了 一个 我们 你们 他们 这个 那个 就是 不是 什么 怎么 可以 但是 ' +
  '而且 因为 所以 如果 然后 还是 已经 现在 时候 知道 觉得 没有 有点 其实 真的 ' +
  '应该 可能 这样 那样 一下 自己 还有 也是 都是 不会 不能 就去 我在 你在 ' +
  '小雅 主人 可以 需要 看看 每个 这些 那些 有些 这么 那么 是不 不 是 ' +
  '用了 动作 今天 明天 昨天 一样 一些 一直 东西 事情 问题 发现 工作 开始 之后 之前 当时 ' +
  '一句 一条 一次 一点 说话 的话 这边 那边 里面 出来 起来 下去 上来 看到 听到 想到 ' +
  '起来 亲亲 站给 你可 可以 好的 对了 好像 可能 应该 只是 直接 之前 之后').split(' '));

const SYSTEM_NOISE = ['Current runtime context', 'This snapshot supersedes',
  'Time sampled', 'Browser time zone', 'DeepSeek Harness implementation'];

function wordsOf(text, segmentFn) {
  if (segmentFn) return segmentFn(text);
  const out = [];
  const zh = String(text).replace(/[^\u4e00-\u9fa5]/g, '');
  for (let i = 0; i < zh.length - 1; i++) out.push(zh.slice(i, i + 2));
  return out;
}

function usable(w) {
  return w.length >= 2 && !STOP.has(w) && /^[\u4e00-\u9fa5]+$/.test(w);
}

export function loadEvents(root) {
  const out = [];
  const p = path.join(root, 'events.jsonl');
  if (!fs.existsSync(p)) return out;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    out.push({ n: o.n, at: o.at, day: String(o.at).slice(0, 10), who: o.who, text: o.text });
  }
  return out;
}

export function recentTurns(events, n = 12) {
  return events.filter((e) => e.who !== '动作' && !SYSTEM_NOISE.some((x) => String(e.text).includes(x))).slice(-n);
}

// 基线：整个语料里每个词的次数。
// 这个要跑全库，贵，所以缓存到 data/focus-baseline.json。
function baseline(events, segmentFn, root, dictSize, onlyBefore) {
  // onlyBefore：只用这一天之前的数据当基线。
  // 回放时必须给——否则会"偷看未来"（用窗口之后的数据算基线，等于作弊）。
  if (onlyBefore) {
    const cnt = new Map();
    let total = 0;
    for (const e of events) {
      if (e.day >= onlyBefore) break;          // events 按时间有序
      if (e.who === '动作') continue;
      const t = String(e.text || '');
      if (SYSTEM_NOISE.some((x) => t.includes(x))) continue;
      for (const w of new Set(wordsOf(t, segmentFn))) {
        if (!usable(w)) continue;
        cnt.set(w, (cnt.get(w) || 0) + 1);
        total++;
      }
    }
    return { cnt, total, cached: false };
  }
  const cachePath = root ? path.join(root, 'focus-baseline.json') : null;
  if (cachePath && fs.existsSync(cachePath)) {
    try {
      const c = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (c.version === 1 && c.events === events.length && c.dict === dictSize) {
        return { cnt: new Map(Object.entries(c.cnt)), total: c.total, cached: true };
      }
    } catch { }
  }
  const cnt = new Map();
  let total = 0;
  for (const e of events) {
    if (e.who === '动作') continue;
    const t = String(e.text || '');
    if (SYSTEM_NOISE.some((x) => t.includes(x))) continue;
    for (const w of new Set(wordsOf(t, segmentFn))) {
      if (!usable(w)) continue;
      cnt.set(w, (cnt.get(w) || 0) + 1);
      total++;
    }
  }
  if (cachePath) {
    try {
      fs.writeFileSync(cachePath, JSON.stringify({
        version: 1, events: events.length, dict: dictSize, total,
        cnt: Object.fromEntries(cnt),
      }));
    } catch { }
  }
  return { cnt, total, cached: false };
}

// 我自己维护的"一直在心上的"清单（机器分不出"长期在心上"和"常用词"）
export function readMine(root) {
  if (!root) return { list: [], updated: null };
  const p = path.join(root, '..', 'focus.json');
  const alt = path.join(root, 'focus.json');
  for (const f of [p, alt]) {
    if (!fs.existsSync(f)) continue;
    try {
      const o = JSON.parse(fs.readFileSync(f, 'utf8'));
      return { list: o['一直在心上的'] || [], updated: o['更新'] || null };
    } catch { }
  }
  return { list: [], updated: null };
}

export function focusTopics(events, opts = {}) {
  const days = opts.days || 7;
  const segmentFn = opts.segment;
  const root = opts.root || null;
  const dictSize = opts.dictSize || 0;

  const lastDay = opts.asOf || events.reduce((a, e) => (e.day > a ? e.day : a), '');
  const since = new Date(Date.parse(lastDay + 'T00:00:00Z') - (days - 1) * 86400000).toISOString().slice(0, 10);
  const recent = events.filter((e) => e.day >= since && e.day <= lastDay && e.who !== '动作'
    && !SYSTEM_NOISE.some((x) => String(e.text).includes(x)));

  // 回放时基线只能用窗口之前的数据（否则偷看未来）
  const base = baseline(events, segmentFn, root, dictSize,
    opts.baseBefore || (opts.asOf ? since : null));

  const stat = new Map();
  let recentTotal = 0;
  for (const e of recent) {
    for (const w of new Set(wordsOf(String(e.text || ''), segmentFn))) {
      if (!usable(w)) continue;
      recentTotal++;
      if (!stat.has(w)) stat.set(w, { days: new Set(), count: 0, sample: null, n: e.n });
      const s = stat.get(w);
      s.days.add(e.day);
      s.count++;
      if (!s.sample) { s.sample = String(e.text).replace(/\n/g, ' ').slice(0, 56); s.n = e.n; }
    }
  }

  const fresh = [];       // 新起的（机器找）
  // 基线太小就不判断（数据刚开始那几天，任何词都会"暴增"）
  const BASE_MIN = opts.baseMin || 3000;
  const baseReady = base.total >= BASE_MIN;

  for (const [w, s] of stat) {
    // 按基线推算：这个窗口里"本来应该出现多少次"
    const baseRate = (base.cnt.get(w) || 0) / Math.max(1, base.total);
    const expected = baseRate * recentTotal;
    // 平滑：+1，避免 expected≈0 时 lift 爆炸（379 倍、895 倍那种）
    const lift = (s.count + 1) / (expected + 1);
    if (!baseReady) continue;
    if (s.days.size >= 3 && s.count >= 8 && lift >= 1.5) {
      fresh.push({
        word: w, days: s.days.size, count: s.count, lift,
        sample: s.sample, n: s.n,
        score: Math.log2(1 + lift) * s.days.size * Math.log2(1 + s.count),
      });
    }
  }
  fresh.sort((a, b) => b.score - a.score);

  // 去重：互相包含的只留一个
  const dedupe = (arr, k) => {
    const out = [];
    for (const c of arr) {
      if (out.length >= k) break;
      if (out.some((p) => p.word.includes(c.word) || c.word.includes(p.word))) continue;
      out.push(c);
    }
    return out;
  };

  return {
    since, recentTotal, cached: base.cached,
    fresh: dedupe(fresh, opts.topK || 5),
    mine: readMine(root),
  };
}

export function renderFocus(events, opts = {}) {
  const turns = recentTurns(events, opts.recentN || 8);
  const f = focusTopics(events, opts);
  const lines = [];
  lines.push('【这几天新起的】');
  if (!f.fresh.length) lines.push('  （没有明显新起的事）');
  for (const c of f.fresh) {
    lines.push('  · ' + c.word.padEnd(6) + ' 跨' + c.days + '天 ' + String(c.count).padStart(4) +
      '次  平时的 ' + c.lift.toFixed(1) + ' 倍  ← #' + c.n);
  }
  lines.push('');
  lines.push('【一直在心上的】（我自己记的）');
  if (!f.mine.list.length) lines.push('  （空着）');
  for (const x of f.mine.list) lines.push('  · ' + x);
  lines.push('');
  lines.push('【眼前】');
  for (const t of turns) {
    lines.push('  ' + t.at.slice(5, 16) + ' ' + t.who + '：' + String(t.text).replace(/\n/g, ' ').slice(0, 70));
  }
  return lines.join('\n');
}
