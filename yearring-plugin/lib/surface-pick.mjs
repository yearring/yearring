// 由 yearring-plugin/index.js 原样搬出（2026-12-18，适配第1步·绞杀者）
// 浮现的“挑”：第一层（池子）/第二层（旧事） + 仲裁。
// 它要的东西（读账本/心愿、分词、池子、日期）由调用方用 deps 递进来。
export function surfacePick(c, st, ctx, deps) {
  const open = deps.surfReadOpen().filter((x) => !st.items[x.key]?.sleep);
  const wishes = deps.surfReadWishes().filter((x) => !st.items[x.key]?.sleep);

  const layer1 = () => {
    // ★ 2026-12-11 大改：第一层不再只看「账本 + 心愿」，改走 pool.mjs 的五源池子。
    //   为什么：只有 4 条候选 × 一天一条 → 四天轮一圈，看着像「老是同一句话」。
    //   现在是 30 条（心事 25 / 待办 5），两条线各浮一条，合在同一条消息里。
    //   查证时顺带修掉两个老 bug（详见 pool.mjs 顶部注释）：
    //     ① 待看.md 是 CRLF 行尾，老正则匹配不上 → 一条都读不到
    //     ② 心愿「想要听得见声」被追加进「## 已经做掉的」小节 → 从来没当过候选
    const todayStr = deps.surfToday();
    const skip = new Set();
    for (const [k, v] of Object.entries(st.items || {})) {
      if (!v) continue;
      if (v.sleep) { skip.add(k); continue; }
      if (v.cool) {
        const days = (Date.now() - Date.parse(v.cool)) / 86400000;
        if (days < 30) skip.add(k);
        else { delete v.cool; v.shown = 0; }        // 睡满 30 天 → 醒过来，计数归零
      }
    }
    let p;
    try {
      p = deps.buildPool({ mem: deps.mem, home: deps.home, skip });
    } catch { p = { mind: [], todo: [] }; }

    const score = (x) => st.items[x.key]?.shown || 0;
    const choose = (arr) => {
      const fresh = (arr || []).filter((x) => st.items[x.key]?.lastDay !== todayStr);
      if (!fresh.length) return null;
      return [...fresh].sort((a, b) => score(a) - score(b))[0];
    };
    const m = choose(p.mind);
    const td = choose(p.todo);
    const first = m || td;
    if (!first) return null;
    const also = (first === m ? td : m);
    const slim = (x) => (x ? { kind: x.kind, key: x.key, text: x.text, from: x.from, ageDays: x.ageDays } : null);
    return Object.assign(slim(first), {
      layer: 1,
      lane: first === m ? 'mind' : 'todo',
      also: slim(also),
    });
  };

  const layer2 = () => {
    // 2026-11-24 修：他说话的时候，取词**只用他的话**。
    //   以前把账本也拼进来，结果「我刚刚吃完泡面哦」被账本里的「挪近」抢了，
    //   浮出来的是板子的事，不是泡面。
    //   自由时间/门/心跳不受此限（那些场合没有"他的话"，本来就该从手上取）。
    const parts = [];
    if (!ctx.onlyRecent) {
      if (open[0]) parts.push(open[0].text);
      if (wishes[0]) parts.push(wishes[0].what || wishes[0].text);
    }
    if (ctx.recent) parts.push(ctx.recent);
    const raw = parts.join(' ').slice(0, 200);
    if (!raw) return null;
    const d = deps.surfDistill(c, raw);
    if (!d || !d.w) return null;
    const r = c.search(d.w, 8);
    const rows = (r.rows || []).slice().sort((a, b) => {
      if (Math.abs(b.m - a.m) > 1e-9) return b.m - a.m;
      const wa = deps.roleOf(a.ev) === 'user' ? 0 : 1;
      const wb = deps.roleOf(b.ev) === 'user' ? 0 : 1;
      if (wa !== wb) return wa - wb;
      return Date.parse(b.ev.at) - Date.parse(a.ev.at);
    });
    const today = deps.surfToday();
    for (const x of rows) {
      if (x.m < 0.6) continue;
      const rl = deps.roleOf(x.ev);
      if (rl !== 'user' && rl !== 'assistant') continue;
      const t = String(x.ev.text || '');
      if (t.startsWith('［动作］') || t.includes('［动作］用了')) continue;
      if (deps.surfDay(x.ev.at) === today) continue;
      const key = '事件:#' + x.n;
      if (st.items[key]?.shown) continue;
      return { layer: 2, kind: '旧事', key, ev: x.ev, m: x.m, q: d.w, n: d.n };
    }
    return null;
  };

  // 仲裁：C（有具体话题先第二层）+ B（连续 3 次走第一层 → 第 4 次强制第二层）
  const con = ctx.recent ? deps.surfDistill(c, ctx.recent) : null;
  const hasTopic = con && con.n > 0 && con.n <= 200;
  const force2 = (st.streak || 0) >= 3;

  let pick = null, via = '';
  // onlyRecentNoFallback（2026-11-24 修）：
  //   他说话的时候，第二层想不起来就**闭嘴**，不退回第一层。
  //   为什么：第一层是"我手上的事"（板子调优之类），跟他在说的事无关；
  //   实测「今天下小雨了」会退回第一层、浮出"板子耳朵调优"——跑题。
  if (hasTopic || force2) {
    pick = layer2();
    via = pick ? (force2 && !hasTopic ? 'B保底' : 'C话题:' + con.w) : '';
    if (!pick && !ctx.onlyRecent) { pick = layer1(); via = via ? via + '→退回一层' : ''; }
  } else if (ctx.onlyRecent) {
    pick = null;                       // 他说话又没有具体话题 → 不给
  } else {
    pick = layer1() || layer2();
  }
  if (!pick) return null;
  if (pick.layer === 1) st.streak = (st.streak || 0) + 1; else st.streak = 0;
  pick.via = via;
  return pick;
}
