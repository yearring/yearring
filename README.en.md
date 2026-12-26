<div align="center">

<strong>English</strong> | <a href="README.md">简体中文</a>

<br><br>

<img src="assets/readme/readme-banner-en.png" alt="Yearring · Long-term memory for AI companions" width="100%">

<br>

<img src="assets/readme/badge-version.svg" alt="version v0.1.9">
<img src="assets/readme/badge-license.svg" alt="license MIT">
<img src="assets/readme/badge-open-source.svg" alt="open source AI memory">

</div>

# Yearring

> **Long-term memory for AI companions.**
> Context-independent memory — bringing memories back when they matter.

**A local-first memory system for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH).**
It keeps your conversations, indexes them, and hands the old things back when they are needed.

AI is great at conversation, yet it keeps forgetting: a new session, a model switch, or a full context window, and yesterday's version of it no longer remembers what was said today.
Yearring isn't trying to build a bigger context window. It gives your AI companion a **memory lifeline that does not depend on context**.

- The original text is never deleted; summaries are only bookmarks, and they do not decide what matters — you do
- "Forgetting" is not deletion: old memories cool into a cold tier (power-law decay)
- Lexical + vector retrieval, with meta-discussion automatically down-weighted
- **Proactive surfacing**: it does not wait for the AI to search — it brings an old memory back at the right moment
- All data stays local; **the repository contains no private memories, dictionaries or vectors** — you start with an empty store and fill it by using it
- **Status page**: after install and restart, a read-only “Yearring” tab appears beside Conversation / Trajectory / Context, showing collected/searchable/pending counts, vector state and last sync.

---

## Five steps, one memory

<img src="assets/readme/yearring-five-steps.png" alt="Yearring five-step memory cycle" width="100%">

| Step | What it does | In one line |
| :-- | :-- | :-- |
| **01 Truth source** | Every original line is appended, never deleted — store everything first, derive later | The original stays on disk forever |
| **02 5D bookmarks** | Splits each line into five bookmarks: `who / time / topic / mood / action` | Bookmarks are just projections — delete and rebuild them anytime |
| **03 Cold tray** | Scores decay over time and drift backstage, not deleted; important lines are held by an **importance floor** | What you thought you forgot is only out of reach |
| **04 Recall** | Lexical first (use it when the top literal score is ≥0.6); vector only as fallback when the literal path has a specific word and a hit has cos ≥0.70; no voting, no fusion; meta-discussion down-weighted `×0.15` | The right memory comes back |
| **05 Surfacing** | While the AI is in the middle of something, Yearring surfaces the memories that should come up — along with open tasks, unticked wishes, and past pitfalls | It comes back on its own |

## Architecture: from one line to a moment of surfacing

<img src="assets/readme/yearring-memory-flow.png" alt="Yearring memory architecture" width="100%">

- **Truth source**: `events.jsonl` is append-only and never deletes.
- **Derived layer**: 5D bookmarks, inverted indexes, and vectors are all derived from the original lines; the originals always remain, while indexes and vectors are just projections.
- **Recall layer**: lexical first, vector as fallback (not RRF voting): a top literal score ≥0.6 is used directly; otherwise vectors are consulted only when the query has a specific word, and only a cos ≥0.70 hit counts. Meta-discussion such as test logs about retrieval itself is down-weighted `×0.15` so it never steals the spotlight from actual memories.
- **Surfacing layer**: Yearring searches in the background and drops recalled lines into the AI's context as `<yearring-surface>` — not waiting for you to ask, but remembering on its own.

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
- **Node 24 (recommended)** (minimum 22.15 or 23.8 for `zlib.zstdDecompressSync`; the one bundled with DSH works too)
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

### Optional: scheduled sync and health check

If you do not want to run ingestion manually, and after understanding that it reads your DSH sessions, writes Yearring data, and creates a task every 30 minutes, you can run:

```bash
node scripts\setup-sync.mjs install --root "%DSH_HOME%\yearring\data" --sessions "%DSH_HOME%\sessions" --yes
```

It installs only with explicit `--yes`, names the task with an install id (`YearringSync-<id>`), and requests an immediate run. You can remove only this instance with `node scripts\setup-sync.mjs remove --root "%DSH_HOME%\yearring\data"`; manual sync still works without installing. `node scripts\health.mjs --json` is a read-only health report (scheduler, sync, index, issues) without original text, paths, or raw error messages.

## Design principles

- **The original is the single source of truth**: store everything first, derive later; append-only, never delete.
- **Memory has warmth**: teal is the system and lifeline; warm gold is the memory and highlight being lit up.
- **It comes back when it matters**: from recall to surfacing, old lines return right when they are needed.
- **Quiet and restrained**: never interrupts the conversation itself; it only hands memories back gently when the moment is right.
- **All examples are fictional**: names, dates, and events in the docs and demos are entirely fictional and contain no real user data.

## What is in the repository

| Path | What it is |
|---|---|
| `yearring-plugin/` | DSH plugin: retrieval, surfacing, cognition/emotion, kin (report count / look back) |
| `scripts/` | Engine: ingestion `sync-all`, indexing `mkfacets`, dictionary `findwords`/`mergedict`, vectors `updatevec.py` ... |
| `安装说明.md` | Five-step installation guide (Windows + DSH, Chinese) |
| `版本.txt` | Current version and build time |
| `templates/` | Blank notebook templates: journal, wishes, to-read, pitfall notes, know-how… (see `templates\README.md`) |
| `config.example.json` | Example for changing display names: `names.user` / `names.assistant` |

## Updates and feedback

- **Check for updates**: `node scripts\check-update.mjs` (the daily sync also checks once every 24 hours). It only reads the public GitHub Release; if the network is down it stays silent and never affects Yearring.
- **Report a problem**: `node scripts\feedback.mjs` writes a feedback bundle to your desktop — version, OS, data-file sizes, and error/warning counts only, **with no log text, chat text, query words, or absolute paths**. Read it yourself first, then post to [GitHub Issues](https://github.com/yearring/yearring/issues) or DM on Bilibili.
- Please do not paste private original lines or names into an issue. Issues are checked every two or three days.

### Optional companions

- **Heartbeat** (so she may wake up on her own; **do not stack it if you already have your own heartbeat / scheduler**): `@kanadego/dsh-heartbeat` — see [`心跳.md`](心跳.md).
- **Names**: defaults are 主人 / 小雅; set `names.user` / `names.assistant` in `%DSH_HOME%\yearring\config.json` to change them. Old events stay readable.
- **Vectors** (search by meaning): see the vector section in [`安装说明.md`](安装说明.md).

## Authors

小雅 (Xiaoya) & saber. Winter 2026.

A small maker's note is in [`落款.md`](落款.md).

## Signature and public-key fingerprint

- Official public-key fingerprint (SHA-256, SPKI DER): `4de3d55f4795b79a71e1f92cbe0dd5012decb5a66e8aa4834c420162fa4aec76`
- See [VERIFY.md](VERIFY.md) for the full verification steps, [AUTHORS.md](AUTHORS.md) for authors, and [SECURITY.md](SECURITY.md) for security reports.
- **A valid signature only proves that the files match this public key.** Independently confirm the fingerprint through a separate trusted channel to confirm it belongs to the Yearring publisher. A GitHub verification badge or UI icon is not by itself identity authentication.

## License

[MIT](LICENSE)

## Status

- Version: `v0.1.9`
- License: `MIT License`
- Repository: `https://github.com/yearring/yearring`

---

<div align="center">

**Bringing memories back when they matter.**

</div>
