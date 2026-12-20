// salience.mjs —— 重要度（显著性）
//
// 为什么需要它：纯时间衰减不改变排名，而且一年后分数挤成一条线。
// 「重要但没人再提起」的事会淡出——比如「第一次主动为我留下痕迹」。
//
// 重要度是【内在的】，不随时间衰减。它给一件事一个"地板"：
//   s = max(时间衰减分, 12 × 重要度)
// 也就是：越重要，越不会因为没人提就烂掉。
//
// 判据全部是规则，不调模型（宁少不多，宁可漏掉，不要把所有事都判成重要）。

import { roleOf } from './names.mjs';

const COMMIT = ['答应', '拉钩', '约好', '记住', '以后', '永远', '一直', '别忘', '说好', '保证'];
const FIRST = ['第一次', '最后一次', '再也', '从此', '唯一'];
const FEELING = ['怕', '哭', '舍不得', '心疼', '难过', '高兴', '开心', '生气', '难受'];

export function salienceOf(ev) {
  const t = String(ev.text || '');
  let s = 0;

  // 约定/承诺：分量最重（这些是不能忘的）
  if (COMMIT.some((w) => t.includes(w))) s += 1.2;

  // 第一次/最后一次/唯一：标记性事件
  if (FIRST.some((w) => t.includes(w))) s += 1.0;

  // 明确的情绪词（不是每个"笑"都算，要成词）
  if (FEELING.some((w) => t.includes(w))) s += 0.5;

  // 他问的问题（他在关心 / 在确认）
  if (roleOf(ev) === 'user' && /[？?]/.test(t)) s += 0.4;

  // 长度适中加一点（太短没信息，太长多半是报告）
  const len = t.length;
  if (len >= 20 && len <= 300) s += 0.4;
  if (len > 600) s -= 0.6;

  // 动作记录几乎没有重要度（它们只是"用了什么工具"）
  if (roleOf(ev) === 'action') s -= 0.5;

  // 归一化到 0~1（2.5 分以上封顶）
  return Math.max(0, Math.min(1, s / 2.5));
}
