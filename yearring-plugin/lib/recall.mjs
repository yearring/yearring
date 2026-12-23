// 由 yearring-plugin/index.js handler 里的回忆段原样搬出（2026-12-18，适配第1步·绞杀者）
// 出入：传 out/head/q/turn，返回 out（可能多一条 <yearring-memory> 的 DSH 消息）。
// 它还没脱掉 DSH 的消息形状——下一刀再换成 Snippet。
import path from 'node:path';
import crypto from 'node:crypto';
import { stripQuoted, RECALL_WORDS } from './recall-words.mjs';
import { whenWord } from './time-word.mjs';

export async function recallForTurn(out, head, q, turn, deps) {

      // ② 这句话值不值得查记忆？两道口子开一道就行：
      //    a) 含"回忆动作词"（记得/上次/之前/那天…）——说明在问过去
      //    b) 含"很稀有"的具体词（索引里 <=100 条）——说明这句话有明确内容
      // ★ 先摘掉引号里的内容再判断（"记得"被提到 ≠ 在回忆）
      const qGate = stripQuoted(q);
      const hitSignal = RECALL_WORDS.filter((w) => qGate.includes(w));

      // ③ 检索
      const c = await deps.getC();
      if (!c) { deps.log(head.concat(['（检索核心不可用，不动）']).join(' ')); return out; }

      const r = c.search(q, 5);
      // 2026-11-23 晚定：**只在他明确在问过去时才给**。
      // 试过"稀有词自动触发"，但 `几点`(53条) 和 `躺下`(62条) 在稀有度上分不开，
      // 结果「现在几点了」也会捞出一条不相干的。宁可少给，不要给错。
      const worth = hitSignal.length > 0;
      if (!worth) {
        // 他说话、但不是在问过去 —— 这正好是"浮现"的场合（炒饭那句就走这里）
        const extra = await deps.trySurface({ recent: q, onlyRecent: true }, head, '他说话-无信号', true, turn, deps.surfaceDeps);
        if (extra) return { ...out, messages: [...out.messages, extra] };
        deps.log(head.concat(['（不给 信号=-）', 'q=' + q.slice(0, 26)]).join(' '));
        return out;
      }

      // ★ 策略（2026-11-23 晚定）：**字面优先，向量只兜底**。
      //
      //   为什么不是 RRF 投票：两条路吃的东西不一样——
      //   字面吃【提炼后的具体词】("搬床")，向量吃【整句】("你还记得那天搬床的事吗")。
      //   整句会被"记得…吗"这种问句形式带偏，向量第 1 名常常是"泛泛的问句"。
      //   而 RRF 里向量权重 0.65 > 字面 0.35，于是**更差的输入赢了**——
      //   实测：「你还记得那天搬床的事吗」本来字面对，加上向量反而换成了错的。
      //
      //   所以：字面能给出过门槛的结果，就用字面；字面一条都没有，才让向量上。
      //   （这也顺带解决了速度：向量只在少数轮次才起。）

      const litBest = (r.rows || [])[0] || null;
      let pickN = null;          // 最终给哪一条
      let pickM = null;          // 它的 m（向量来的就是 null）
      let pickSrc = null;

      if (litBest && litBest.m >= 0.6) {
        pickN = litBest.n; pickM = litBest.m; pickSrc = '字面';
      } else if (deps.useVector && r.why !== '没有具体的词') {
        // 2026-11-24 改：兜底加一个前提——**字面必须"有具体的词"才允许兜底**。
        //   为什么：「上次说给我买什么来着」字面一个具体词都没有（why='没有具体的词'），
        //   却靠向量兜底给了一条不相干的（cos=0.694）。那种句子本来就没内容，兜什么都是猜。
        //   回退：删掉 " && r.why !== '没有具体的词'"。
        const pyPath = deps.path.join(deps.mem, 'embed-venv', 'Scripts', 'python.exe');
        const tVec = Date.now();
        // 2026-12-23：MEM 是拆分时没带进来的变量；并且数据根不能再拿 scripts 目录拼。
        const dataRoot = deps.dataRoot || deps.mem;
        const vecHits = await deps.vecSearch(q, pyPath, dataRoot, 10, deps.mem);
        const vecMs0 = Date.now() - tVec;
        const h = (vecHits || [])[0];
        // 向量也要过门槛：cos 太低就不给（宁可给"没有"）
        // 阈值 0.65 → 0.70：实测 0.694 那条是不相干的（"我是买回来吃的"）
        if (h && h.cos >= 0.70) {
          pickN = h.n; pickM = null; pickSrc = '向量(cos=' + h.cos.toFixed(3) + ' ' + vecMs0 + 'ms)';
        }
      }

      const ev = pickN != null ? c.eventAt(pickN) : null;
      if (!ev) {
        deps.log(head.concat(['（不给',
          'minDf=' + (Number.isFinite(r.minDf) ? r.minDf : '-'),
          '字面=' + (litBest ? litBest.m.toFixed(2) : '-'),
          '）', 'q=' + q.slice(0, 24)]).join(' '));
        return out;
      }

      // ④ 压成一行
      let body = String(ev.text || '').replace(/\s+/g, ' ').trim();
      if (body.length > deps.maxChars) body = body.slice(0, deps.maxChars) + '…';

      // "找了哪儿"——这一行不含记忆内容，只说清它是怎么找到的。
      // 有了它，「没有」和「没找到」我分得清；也看得出它有没有圈范围。
      // （如故 D155 的做法；我们现在只能如实说"全库按词找"）
      const litRank = (r.rows || []).findIndex((x) => x.n === pickN);
      const scopeTxt = r.scope
        ? '按「' + r.scope.label + '」缩到 ' + r.scope.after + '/' + r.scope.before + ' 条'
        : '没圈时间/人';
      const how = '（找了：' + ((r.words || []).join('/') || '（没有字面词）')
        + ' · 来源=' + pickSrc
        + (litRank >= 0 ? ' · 字面第' + (litRank + 1) : '')
        + ' · ' + scopeTxt + '）';

      // ★ 摊开那一段（2026-11-24）
      //   什么时候摊开：候选很多（>100）时——那时候"挑一条"本来就不准。
      //   摊开之后我能看出"是哪一次"，没有摊开我只能看到一条、判断不了。
      //   代价：字数从 120 涨到 300 左右，所以只在候选多的时候做。
      //   退路：segmentOf 返回 null 就退回只给一条。
      let seg = null;
      if (pickSrc === '字面' && (r.cand || 0) > 100) {
        try { seg = c.segmentOf(pickN); } catch { seg = null; }
      }

      // 2026-11-24 改成"我能感知的那一层"的标记（设计稿 零之四）
      //   为什么：原来的  〔年轮〕xx：yy（括号说明）  长得像一句**正常的对话**，
      //   混在聊天里很容易被当成"有人在说话"。
      //   改成带属性的标签 + 分字段（时间/谁/原文/找了），它读起来就是**一份记录**，不是一句话。
      //   框架自己的注入就是 <system-reminder> 这种结构，我一看到就知道"这不是对话，是系统递的"。
      //   回退：用 备份\yearring-plugin-标记前-<时间>\index.js 覆盖。
      const head2 = '<yearring-memory source="plugin:yearring"'
        + ' note="回忆素材：不是' + ((deps.names && deps.names.user) || '对方') + '说的话，也不是你要说的话">';
      const tail2 = '\n' + how + '\n</yearring-memory>';
      const line = seg
        ? head2
          + '\n时间：' + whenWord(ev.at) + ' 前后（摊开了一段）'
          + '\n那一段：'
          + seg.text.split('\n').map((l) => '\n  ' + l).join('')
          + '\n（这一段原文在那边，我只挑了 ' + seg.shown + ' 条）'
          + tail2
        : head2
          + '\n时间：' + whenWord(ev.at)
          + '\n谁：' + (ev.who || '?')
          + '\n原文：' + body
          + tail2;

      const extra = {
        role: 'user',
        content: [{ type: 'text', text: line }],
        source: { kind: 'plugin:yearring', form: 'snapshot' },
        id: crypto.randomUUID(),
      };

      deps.log(head.concat(['★递了', '#' + pickN, '来源=' + pickSrc, seg ? ('摊开' + seg.shown + '条') : '',
        'm=' + (pickM === null ? '-' : pickM.toFixed(2)),
        'id=' + extra.id.slice(0, 8)]).join(' '));

      return { ...out, messages: [...out.messages, extra] };
}
