// decay2.mjs —— 自身分：按真实遗忘曲线衰减
//
// 依据（艾宾浩斯 1885 / 阿姆斯特丹 2015 重做，曲线几乎一样）：
//   20分钟 58% | 1小时 44% | 1天 34% | 6天 25% | 1个月 21%
// 特征：先快后慢；掉不到零。
//
// 拟合结果：幂律最贴  R ≈ 0.34 × 天数^(-0.17)
//   （验证：6 天算 25.0%（实测 25%）；30 天算 18.9%（实测 21%））
// 指数函数不行：6 天就掉到 21%，后面太陡。
//
// 注意：幂律永远掉不到 3（我们的冷盘门槛），所以冷热按【排名】判，不按绝对分。

export const START = 12;        // 满分（刚存进来）
export const ALPHA = 0.17;      // 幂律指数
export const REF_BONUS = 0.12;  // 每次被想起，起点抬高多少
export const COLD_RATIO = 0.5;  // 分数排在后 50% 且够久没碰 → 冷
export const COLD_MIN_DAYS = 7; // 太新的不该冷，不管分数高低

// 从"上次被想起"到今天，过了几天（小数）
export function daysSince(lastTouchMs, nowMs) {
  return Math.max(0, (nowMs - lastTouchMs) / 86400000);
}

// 自身分
//
// 两个来源，取大的那个：
//   ① 时间衰减：12 × (1+d)^-0.17 × (1 + 0.12×refs)
//        —— 按真实遗忘曲线（先快后慢、掉不到零）
//   ② 重要度地板：12 × salience
//        —— 重要的事不因为"没人再提"就烂掉
//
// 为什么要地板：纯时间衰减不改变排名（所有人都走同一条曲线，只是平移），
// 一年后整个库会挤成一条线，排序完全由出生时间决定。
// 重要度是内在的、不随时间衰减，它给重要的事一个底。
export function scoreOf(lastTouchMs, refs, nowMs, salience = 0) {
  const d = daysSince(lastTouchMs, nowMs);
  const base = START * Math.pow(1 + d, -ALPHA);
  const decay = base * (1 + REF_BONUS * Math.min(refs || 0, 20));
  const floor = START * Math.max(0, Math.min(1, salience));
  return Math.min(START, Math.max(decay, floor));
}

// 冷热：按排名判
//   items: [{ n, s, days }]
//   返回 Set，里面是冷的事件号
export function coldSet(items) {
  const eligible = items.filter((x) => x.days >= COLD_MIN_DAYS);
  eligible.sort((a, b) => a.s - b.s);
  const cut = Math.floor(eligible.length * COLD_RATIO);
  const cold = new Set();
  for (let i = 0; i < cut; i++) cold.add(eligible[i].n);
  return cold;
}
