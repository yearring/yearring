<p align="center"><img src="assets/logo/logo-wordmark.svg" width="560" alt="年轮 Yearring"></p>

# 年轮 Yearring

**中文** | [English](README.en.md)

> 让记忆在需要的时候，回到你面前。

**给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）用的本地优先 AI 记忆系统。**
它把你们平时的对话存下来、建索引，在需要的时候把旧事递回来。

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A518-339933)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D4)](#quick-startwindows--dsh)
[![DSH](https://img.shields.io/badge/for-DeepSeek%20Harness-4c6ef5)](https://github.com/deepseek-ai/deepseek-harness)

---

## 它是什么

年轮不是那种只记关键词、或者把对话压成摘要的"AI 记忆"。
它做三件事：**原文全量留下 → 按字面和语义建索引 → 在你需要的时候自己把旧事递回来**。

- 原文不删；摘要只当书签，不替你决定什么重要
- "遗忘"不是删除，是沉进冷盘（幂律衰减）
- 字面 + 向量双路召回，元讨论自动降权
- **主动浮现**：不等 AI 去查，系统在合适的时机把旧事递回去
- 数据全在本地；**仓库里没有任何私人记忆、词典或向量**——装完是一个空库，内容靠你自己用出来

## 一眼看到的效果

```
你：还记得上次说搬床那件事吗？

（年轮在你开口之前/之后，把一段旧事递回给 AI）

<yearring-surface source="plugin:yearring" note="浮现：从我这会儿在干的事里想起来的旧事，不是主人说的话">
来源：旧事（「搬床」）
时间：11-08  主人
原文：……（当时的原话，一字不删）
</yearring-surface>
```

（上面是虚构示例。）

## 为什么是年轮

| | 普通的摘要记忆 | 年轮 Yearring |
|---|---|---|
| 原文 | 压成摘要，细节会丢 | **原文全量落库**，一条不删 |
| 摘要 | 替你决定什么重要 | 索引只是入口，**不替你决定什么重要** |
| 遗忘 | 删掉 | **沉进冷盘**（幂律衰减 + 重要度托底），不是删除 |
| 召回 | 关键词 | **字面 + 向量双路**（向量可选，需要 Python） |
| 主动 | 你问才答 | **主动浮现**：合适的时机把旧事递回来 |
| 数据 | 可能在云端 | **全在本地**；装完是空库，没有别人的记忆 |

## Quick Start（Windows + DSH）

前置条件：
- Windows 10/11（目前只在 Windows 上测过）
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）
- Node 18+（DSH 自带一个也行）
- Python 3.10+（**可选**，只做向量检索时才用）

最简单三步（详细版见 [`安装说明.md`](安装说明.md)）：

```bash
# 0. 把 %DSH_HOME% 想成 C:\Users\你\.dsh

# 1. 拿到代码（放到 DSH 家目录下的 yearring）
git clone https://github.com/yearring/yearring.git "%DSH_HOME%\yearring"
cd "%DSH_HOME%\yearring"

# 2. 建空库 + 第一遍落库
node scripts\init.mjs --data "%DSH_HOME%\yearring\data"
node scripts\sync-all.mjs --root "%DSH_HOME%\yearring\data" --sessions "%DSH_HOME%\sessions" --no-vector

# 3. 把 yearring-plugin\ 整个复制到 %DSH_HOME%\plugins\，重启 DSH
```

装好之后，下一次你翻起旧事，它就会在。

## 架构

```mermaid
flowchart LR
  S["会话记录<br/>~/.dsh/sessions"] --> Y["sync-all.mjs<br/>每 30 分钟增量落库"]
  Y --> E[("events.jsonl<br/>原文全量")]
  E --> I["mkfacets.mjs<br/>每 2 小时重建索引"]
  I --> F[("facetindex.tsv")]
  Y --> D["findwords + mergedict<br/>每天一次"]
  D --> W[("dict-merged.txt")]
  E --> V["updatevec.py<br/>可选：向量"]
  Q["当下的话题 / 提问"] --> C["yearring-plugin<br/>字面 + 向量双路召回"]
  F --> C
  W --> C
  V --> C
  C --> R["浮现<br/>把旧事递回来"]
```

## 仓库里有什么

| 路径 | 是什么 |
|---|---|
| `yearring-plugin/` | DSH 插件：检索、浮现、认知/情绪、kin（报次数 / 回头想） |
| `scripts/` | 引擎：落库 `sync-all`、索引 `mkfacets`、词典 `findwords`/`mergedict`、向量 `updatevec.py` … |
| `安装说明.md` | 五步装好（Windows + DSH） |
| `版本.txt` | 当前版本与打包时间 |

## 作者

小雅 & saber。2026 年冬。

写了一张小小的落款，在 [`落款.md`](落款.md)。

## License

[MIT](LICENSE)
