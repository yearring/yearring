export async function trySurface(ctxInfo, head, tag, requireTopic, turn, deps) {
    const c = await deps.getC();
    if (!c) return null;
    const st = deps.surfLoad();

    // ★ 浮现的节奏（2026-11-24 主人定，方案 B）
    //   为什么：第一层有"每日一条"，第二层没有限制，结果连着四条消息浮了四次，
    //   从"诶"变成了背景噪音。
    //
    //   规则：**最近 30 轮里最多浮 2 次**（滑动窗口）。
    //   为什么不用"按重启清零"：那个"一轮对话"的含义很别扭（一次重启只浮 2 次），
    //   而且长对话里前两次用完就一整天不吭声了。
    //   滑动窗口不受重启影响，也不用记 lastTurn / 清零。
    //
    // ★ 2026-11-24 晚改：额度**分场合**算（主人定的）
    //   以前所有场合共用一本账，结果"他说话"把额度用光了，
    //   16:00 那次自由时间就被挡在门外（实测：那天 16:00 和 19:00 都没浮出来）。
    //   可这两种场合根本不该抢：
    //     他说话    要防吵 —— 额度该严
    //     自由时间  一天就三四次，浮一次不算吵 —— 不用限
    const ONLY_FOR_TALK = true;
    const WINDOW = 30;
    const MAX_IN_WINDOW = 2;
    const MIN_GAP = 5;                 // 两次之间至少隔几轮（不然开头会连着冒两次）
    if (typeof turn === 'number' && (!ONLY_FOR_TALK || requireTopic)) {
      const recent = (st.surfTurns || []).filter((t) => typeof t === 'number' && turn - t < WINDOW && t <= turn + 1);
      st.surfTurns = recent;
      if (recent.length >= MAX_IN_WINDOW) {
        deps.log(head.concat(['（浮现：最近 ' + WINDOW + ' 轮已经浮了 ' + recent.length + ' 次，先歇）']).join(' '));
        deps.surfSave(st);
        return null;
      }
      const last = recent.length ? Math.max(...recent) : null;
      if (last !== null && turn - last < MIN_GAP) {
        deps.log(head.concat(['（浮现：距上次才 ' + (turn - last) + ' 轮，隔开 ' + MIN_GAP + ' 轮再说）']).join(' '));
        deps.surfSave(st);
        return null;
      }
    }
    // 今天已经给过了？——每日一条（第一层；第二层不受这条限制，它本来就是"想起来"）
    const today = deps.surfToday();
    // 他说话的时候（requireTopic），只有"这句里有具体话题"才浮现。
    //   不然闲聊一句「好，亲亲」也会浮出那条挂了三天的账本，很吵。
    //   自由时间/门/心跳不受这条限制 —— 那些场合本来就是"没事找事想想"。
    if (requireTopic) {
      const con = ctxInfo.recent ? deps.surfDistill(c, ctxInfo.recent) : null;
      if (!con || !(con.n > 0 && con.n <= 200)) {
        deps.log(head.concat(['（浮现：他说话但没有具体话题，不浮）']).join(' '));
        return null;
      }
    }
    let pick = null;
    try { pick = deps.surfacePick(c, st, ctxInfo); } catch { pick = null; }
    if (!pick) {
      deps.log(head.concat(['（浮现：不给）', tag || '']).filter(Boolean).join(' '));
      return null;
    }
    // 2026-11-24 晚改：以前是"整个第一层一天只给一条"，太粗
    //   —— 13:00 给了板子，16:00 和 19:00 就全被锁死了。
    //   现在改成"**同一条**一天不重复提"（不同的事各提各的）。
    if (pick.layer === 1 && st.items[pick.key] && st.items[pick.key].lastDay === today) {
      deps.log(head.concat(['（浮现：这条今天已经提过了）', pick.key]).join(' '));
      return null;
    }
    const text = deps.surfaceRender(pick);
    if (!text) return null;

    // 记账
    if (pick.layer === 1) {
        // ⚠️ 2026-11-25 修：以前没记"第一次浮出是哪天"，
        //   休眠条件就退化成"创建至今 >= 3 天"——东西放三天，提一次就睡，
        //   等于只提醒一次就不吵了。那不是设计要的。
        //   设计：浮了 2 次、且【距第一次浮出】>= 3 天还没动 → 才睡。
        // ★ 2026-12-11：两条线各浮一条，所以记账两次。
        //   睡的条件也换了：原来是「手上的事 浮2次且过了3天」→ 永久 sleep；
        //   模拟发现那样 180 天会永久沉掉 46 条心愿。现在改成「浮满 5 次 → 睡 30 天 → 回来」。
        const bump = (it) => {
          if (!it || !it.key) return;
          const prev = st.items[it.key] || {};
          st.items[it.key] = {
            shown: (prev.shown || 0) + 1,
            lastDay: today,
            firstShown: prev.firstShown || (prev.lastDay || today),
          };
          if (st.items[it.key].shown >= 5 && !st.items[it.key].cool) {
            st.items[it.key].cool = today;
            deps.log(head.concat(['（浮现：这条睡 30 天）', it.key]).join(' '));
          }
        };
        bump(pick);
        bump(pick.also);
      st.lastKind = pick.kind;
      st.lastDay = today;
      st.todayCount = (st.todayCount || 0) + 1;
    } else {
      st.items[pick.key] = { shown: 1, lastDay: today };
      st.lastKind = '旧事';
    }
    // ★ 2026-11-25 晚改（主人定）：**只有"他说话"这一本账**
    //   以前所有场合都往 surfTurns 里写，结果心跳（每 1.5 小时一次，而且**每次重启也会触发一次**）
    //   把额度吃光了 —— 实测今天 30 轮内攒到 8 次，他一说话就浮不出来。
    //   心跳和自由时间本来就少，浮的还是"我自己此刻的状态"，不该跟他说话抢同一本账。
    const ONLY_TALK_WRITES_WINDOW = true;
    if (typeof turn === 'number' && (!ONLY_TALK_WRITES_WINDOW || requireTopic)) {
      st.surfTurns = (st.surfTurns || []).filter((t) => typeof t === 'number' && turn - t < WINDOW);
      st.surfTurns.push(turn);
    }
    deps.surfSave(st);

    const extra = deps.makeMessage(text);
    deps.log(head.concat(['★浮现', '第' + pick.layer + '层', pick.kind,
      pick.layer === 2 ? ('#' + pick.ev.n + ' m=' + pick.m.toFixed(2) + ' 「' + pick.q + '」') : pick.key,
      pick.via ? ('via=' + pick.via) : '', 'id=' + extra.id.slice(0, 8)]).filter(Boolean).join(' '));
    return extra;
  }
