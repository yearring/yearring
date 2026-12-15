// techness.mjs —— 判断一条记录是不是"技术记录"
//
// 要解决的问题：我写了很多"关于检索本身"的记录（测试结果、对比表、日志）。
// 它们字面上大量引用被查询的词，所以查那件事时会抢镜。
// 例：查「发烧 温度计」，抢到第一的是那段「`发烧 温度计` → #69594 ✅」的分析。
//
// 原则：**降权，不排除**。硬过滤会遇到"筛完是零条"。
//
// 两种判法（对比用）：
//   wide   —— 宽：把"结构化长报告"都算进去（B站汇报也会中）
//   narrow —— 窄：只认真元讨论（引用事件号 / 代码块 / 技术词很密）

const TECH_WORDS = [
  '索引', '向量', '检索', 'facet', 'facets', 'recall', 'facetindex', 'mkfacets',
  'encode', 'decode', 'npos', 'idf', 'lift', 'RRF', 'cos', '分词', '嵌入', 'onnx', 'bge',
  '候选', '命中', '降权', '排序', '工作日志', '压测', '验收', '沙盒', '副本',
];

export function technessOf(ev, mode = 'wide') {
  const t = String(ev.text || '');
  const reasons = [];
  let score = 0;

  const arrows = (t.match(/[→⇒]/g) || []).length;
  const marks = (t.match(/[✅❌⚠️]/g) || []).length;
  const bars = (t.match(/\|/g) || []).length;
  const nums = (t.match(/#\d{4,}/g) || []).length;
  const hasCode = /```/.test(t);

  let hitWords = 0;
  const lower = t.toLowerCase();
  for (const w of TECH_WORDS) if (lower.includes(w.toLowerCase())) hitWords++;

  if (mode === 'narrow') {
    // 窄：只认"真的是在讲检索/索引本身"的
    if (nums >= 2) { score += 0.7; reasons.push('事件号×' + nums); }
    if (hasCode) { score += 0.45; reasons.push('代码块'); }
    if (hitWords >= 5) { score += 0.5; reasons.push('技术词×' + hitWords); }
    else if (hitWords >= 3 && (arrows >= 2 || marks >= 2)) { score += 0.3; reasons.push('技术词×' + hitWords + '+格式'); }
    return { techness: Math.min(1, score), reasons };
  }

  // 宽（原来的）
  if (hasCode) { score += 0.35; reasons.push('代码块'); }
  if (arrows >= 2) { score += 0.25; reasons.push('箭头×' + arrows); }
  if (marks >= 2) { score += 0.25; reasons.push('勾叉×' + marks); }
  if (bars >= 4) { score += 0.2; reasons.push('表格竖线×' + bars); }
  if (nums >= 2) { score += 0.25; reasons.push('事件号×' + nums); }
  if (hitWords >= 3) { score += 0.3; reasons.push('技术词×' + hitWords); }
  else if (hitWords >= 2) { score += 0.15; reasons.push('技术词×' + hitWords); }
  if (t.length > 500 && hitWords >= 2) { score += 0.15; reasons.push('长文'); }

  return { techness: Math.min(1, score), reasons };
}

// 查询这边：这个查询像不像在工作？
//   base  —— 只认技术词
//   plus  —— 再加上"我在找自己的汇报/刷视频记录"这类
const WORK_BASE = ['检索', '索引', '向量', '测试', '查询', '召回', '排序', '脚本', '日志', 'facet', 'bench', '压测'];
const WORK_PLUS = ['刷', '视频', '报告', '汇报', 'B站', 'b站', '搜到', '看过', '翻到', '总结'];

export function isWorkQuery(q, mode = 'plus') {
  const s = String(q);
  if (WORK_BASE.some((w) => s.includes(w))) return true;
  if (mode === 'plus' && WORK_PLUS.some((w) => s.includes(w))) return true;
  return false;
}
