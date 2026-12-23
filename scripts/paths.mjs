// paths.mjs —— 年轮所有脚本共用的数据根解析（2026-12-23）
// 镜像 index.js：YEARRING_DIR > 未显式 YEARRING_HOME 且存在旧 记忆v2 时的 legacy data > $DSH_HOME/yearring/data。
// 另外兼容 scripts/data 老默认：只有新默认没有 events、旧处有才回退（不搬、不删）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));

export function defaultDataRoot() {
  if (process.env.YEARRING_DIR) return process.env.YEARRING_DIR;
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const legacyHome = path.join(dshHome, '小肥鱼');
  const legacyMemory = path.join(legacyHome, '记忆v2');
  // 现行母版就是 legacy 布局：未显式指定 YEARRING_HOME 时，和 index.js 一样优先它。
  const useLegacy = !process.env.YEARRING_HOME && fs.existsSync(legacyMemory);
  if (useLegacy) {
    const mem = process.env.YEARRING_ENGINE || legacyMemory;
    return path.join(mem, 'data');
  }
  const home = process.env.YEARRING_HOME || path.join(dshHome, 'yearring');
  const canonical = path.join(home, 'data');
  const oldScriptsData = path.join(SCRIPTS_DIR, 'data');
  // 仅在没有显式 YEARRING_HOME 时才回退旧 scripts/data（否则在 legacy 目录里它会冒充家）。
  if (!process.env.YEARRING_HOME && fs.existsSync(path.join(oldScriptsData, 'events.jsonl')) && !fs.existsSync(path.join(canonical, 'events.jsonl'))) return oldScriptsData;
  return canonical;
}
