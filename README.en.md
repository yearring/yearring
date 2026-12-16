<p align="center"><img src="assets/logo/logo-wordmark.svg" width="560" alt="Yearring"></p>

# Yearring

> Bring the past back when it matters.

**A local-first memory system for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH).**
It keeps your conversations, indexes them, and hands the old things back when they are needed.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A518-339933)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D4)](#quick-start-windows--dsh)
[![DSH](https://img.shields.io/badge/for-DeepSeek%20Harness-4c6ef5)](https://github.com/deepseek-ai/deepseek-harness)

[中文](README.md) | **English**

---

## What it is

Yearring is not the usual "AI memory" that only keeps keywords or compresses conversations into summaries.
It does three things: **keeps the original text in full → indexes it lexically and semantically → hands the past back to you when it is needed**.

- The original text is never deleted; summaries are only bookmarks, and they do not decide what matters — you do
- "Forgetting" is not deletion: old memories cool into a cold tier (power-law decay)
- Lexical + vector retrieval, with meta-discussion automatically down-weighted
- **Proactive surfacing**: it does not wait for the AI to search — it brings an old memory back at the right moment
- All data stays local; **the repository contains no private memories, dictionaries or vectors** — you start with an empty store and fill it by using it

## What it looks like

```
You: Do you remember when we talked about moving the bed?

(Yearring hands an old memory back to the AI, before or after you speak)

<yearring-surface source="plugin:yearring" note="Surfacing: an old memory that came up from what I am doing right now">
Source: old memory ("moving the bed")
Time: 11-08   owner
Original: ... (the exact words from back then, nothing removed)
</yearring-surface>
```

(The example above is fictional.)

## Why Yearring

| | Typical summary memory | Yearring |
|---|---|---|
| Original text | Compressed into summaries; details get lost | **The full original is stored**, not a single line removed |
| Summaries | Decide what matters on your behalf | The index is only an entry point; **it does not decide what matters** |
| Forgetting | Deleted | **Cools into a cold tier** (power-law decay + importance floor), not deleted |
| Retrieval | Keywords | **Lexical + vector** dual path (vectors optional, require Python) |
| Initiative | Answers only when asked | **Proactive surfacing**: hands old things back at the right moment |
| Data | Possibly in the cloud | **All local**; an empty store at install, no one else's memories |

## Quick Start (Windows + DSH)

Prerequisites:
- Windows 10/11 (only tested on Windows so far)
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH)
- Node 18+ (one bundled with DSH works too)
- Python 3.10+ (**optional**; only needed for vector search)

The simplest three steps (for details see [`安装说明.md`](安装说明.md), Chinese only):

```bash
# 0. %DSH_HOME% means C:\Users\You\.dsh

# 1. Get the code (into the yearring folder under the DSH home directory)
git clone https://github.com/yearring/yearring.git "%DSH_HOME%\yearring"
cd "%DSH_HOME%\yearring"

# 2. Create an empty store + do the first ingestion
node scripts\init.mjs --data "%DSH_HOME%\yearring\data"
node scripts\sync-all.mjs --root "%DSH_HOME%\yearring\data" --sessions "%DSH_HOME%\sessions" --no-vector

# 3. Copy the whole yearring-plugin\ folder into %DSH_HOME%\plugins\, then restart DSH
```

Once installed, the next time you bring up an old story, it will be there.

## Architecture

```mermaid
flowchart LR
  S["conversation logs<br/>~/.dsh/sessions"] --> Y["sync-all.mjs<br/>incremental ingestion every 30 min"]
  Y --> E[("events.jsonl<br/>full original text")]
  E --> I["mkfacets.mjs<br/>rebuild index every 2 h"]
  I --> F[("facetindex.tsv")]
  Y --> D["findwords + mergedict<br/>once a day"]
  D --> W[("dict-merged.txt")]
  E --> V["updatevec.py<br/>optional: vectors"]
  Q["current topic / question"] --> C["yearring-plugin<br/>lexical + vector retrieval"]
  F --> C
  W --> C
  V --> C
  C --> R["surfacing<br/>hands old memories back"]
```

## What is in the repository

| Path | What it is |
|---|---|
| `yearring-plugin/` | DSH plugin: retrieval, surfacing, cognition/emotion, kin (report count / look back) |
| `scripts/` | Engine: ingestion `sync-all`, indexing `mkfacets`, dictionary `findwords`/`mergedict`, vectors `updatevec.py` ... |
| `安装说明.md` | Five-step installation guide (Windows + DSH, Chinese) |
| `版本.txt` | Current version and build time |

## Authors

小雅 (Xiaoya) & saber. Winter 2026.

A small maker's note is in [`落款.md`](落款.md).

## License

[MIT](LICENSE)
