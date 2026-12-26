<div align="center">

<a href="README.en.md">English</a> | <strong>简体中文</strong>

<br><br>

<img src="assets/readme/readme-banner.png" alt="年轮 Yearring · 给 AI 伴侣的长期记忆插件" width="100%">

<br>

<img src="assets/readme/badge-version.svg" alt="version v0.1.9">
<img src="assets/readme/badge-license.svg" alt="license MIT">
<img src="assets/readme/badge-open-source.svg" alt="open source AI memory">

</div>

# 年轮 Yearring

> **给 AI 伴侣的长期记忆插件。**
> 不依赖上下文的记忆系统 —— 让记忆，在需要的时候回到你面前。

**给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）用的本地优先 AI 记忆系统。**
它把你们平时的对话存下来、建索引，在需要的时候把旧事递回来。

AI 很会聊天，却总是失忆：新会话、换模型、上下文一满，昨天的它就忘了今天说过的话。
年轮想做的不是更大的上下文，而是给 AI 伴侣装上一条**不依赖上下文的记忆生命线**。

- 原文不删；摘要只当书签，不替你决定什么重要
- "遗忘"不是删除，是沉进冷盘（幂律衰减）
- 字面 + 向量双路召回，元讨论自动降权
- **主动浮现**：不等 AI 去查，系统在合适的时机把旧事递回去
- 数据全在本地；**仓库里没有任何私人记忆、词典或向量**——装完是一个空库，内容靠你自己用出来
- **状态页**：装好重启后，DSH 的「对话 / 轨迹 / 上下文 …」那一排会多出一个只读的「年轮」页签，看已收录、可检索、等待索引、向量与最近同步。


---

## 五步，走完一次记忆

<img src="assets/readme/yearring-five-steps.png" alt="年轮五步机制图" width="100%">

| 步骤 | 它做什么 | 一句话 |
| :-- | :-- | :-- |
| **01 真相源** | 说过的每一句原话只追加、不删除，先全存再派生 | 原话永远在硬盘上 |
| **02 五维书签** | 把原话拆成 `who / time / topic / mood / action` 五张书签 | 书签只是投影，可以随时删除、重建 |
| **03 冷盘** | 时间久了分数衰减，退居幕后而不是删除；重要的话被**重要度地板**锁住 | 你以为忘了的，只是找不到了 |
| **04 召回** | 字面优先（最高分 ≥0.6 就采用）；字面不够、且有具体词时，才用向量兜底（cos ≥0.70）；不投票、不融合；元讨论降权 `×0.15` | 该想起的，递回来 |
| **05 浮现注入** | AI 在做事的当口，年轮把该想起的旧事递回来——也翻翻手上的事、没勾掉的愿望、踩过的坑 | 该想起的，自己回来 |

## 架构：从一句原话，到一次浮现

<img src="assets/readme/yearring-memory-flow.png" alt="年轮记忆架构图" width="100%">

- **真相源**：`events.jsonl` 只追加，不删除。
- **派生层**：五维书签、倒排索引与向量都由原话派生；原话永远在，索引和向量只是投影。
- **召回层**：字面优先、向量兜底（不是 RRF 投票）：字面最高分 ≥0.6 就采用；否则只在查询有具体词时看向量，cos ≥0.70 才给。关于检索本身的测试日志等元讨论会被降权 `×0.15`，不抢正文的风头。
- **浮现层**：年轮在后台自动检索，把想起的旧话拍进 AI 的上下文 `<yearring-surface>` —— 不是等你问，而是它自己想起来。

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
- **Node 24（推荐）**（最低需 22.15 或 23.8，才有 `zlib.zstdDecompressSync`；DSH 自带一个也行）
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

### 可选：自动同步与体检

不想每次手动落库时，可以在明白它会读取 DSH 会话、写入年轮数据并建一个每 30 分钟的计划任务之后运行：

```bash
node scripts\setup-sync.mjs install --root "%DSH_HOME%\yearring\data" --sessions "%DSH_HOME%\sessions" --yes
```

它只在显式 `--yes` 时安装，任务名带安装 ID（`YearringSync-<id>`），并立即运行一次。随时可以 `node scripts\setup-sync.mjs remove --root "%DSH_HOME%\yearring\data"` 移除本实例的调度；不安也会继续能手动同步。`node scripts\health.mjs --json` 是只读体检：看调度、同步、索引与问题项，不输出原话、路径或异常原文。

## 设计原则

- **原话是唯一真相源**：先全存，再派生；只追加，不删除。
- **记忆有温度**：青绿是系统与生命线，暖金是被点亮的记忆与重点。
- **该想起时自己回来**：从「回忆」到「浮现」，让旧话在需要的时候回到面前。
- **安静、克制**：不打扰对话本身，只在该出现的时候轻轻递回来。
- **示例均为虚构**：文档和演示中的人物、日期与事件全部为虚构，不包含真实用户数据。

## 仓库里有什么

| 路径 | 是什么 |
|---|---|
| `yearring-plugin/` | DSH 插件：检索、浮现、认知/情绪、kin（报次数 / 回头想） |
| `scripts/` | 引擎：落库 `sync-all`、索引 `mkfacets`、词典 `findwords`/`mergedict`、向量 `updatevec.py` … |
| `安装说明.md` | 五步装好（Windows + DSH） |
| `版本.txt` | 当前版本与打包时间 |
| `templates/` | 空白的「本子」模板：手帐、心愿、待看、踩过的坑、我会什么…（见 `templates\README.md`） |
| `config.example.json` | 改称呼的示例：`names.user` / `names.assistant` |

## 更新与反馈

- **查更新**：`node scripts\check-update.mjs`（日常同步每 24 小时也会顺手查一次）。它只读 GitHub 的公开 Release；网络不通会安静跳过，不影响年轮。有新版时才会提示。
- **报个问题**：`node scripts\feedback.mjs` 会在你的桌面生成一份反馈包——只有版本、系统、数据文件大小和错误/警告条数，**不导出日志原文、聊天正文、查询词或绝对路径**。先自己打开看一眼，再贴到 [GitHub Issues](https://github.com/yearring/yearring/issues) 或 B 站私信。
- 请别在 Issue 里贴你的原话、人名这类隐私。作者的 GitHub Issues 每两三天看一次。

### 可选搭档

- **心跳**（让她有机会自己醒来；**已经有自己的心跳 / 定时唤醒就别再叠加**）：`@kanadego/dsh-heartbeat` —— 地址与装法见 [`心跳.md`](心跳.md)。
- **改称呼**：默认叫「主人 / 小雅」；在 `%DSH_HOME%\yearring\config.json` 的 `names.user` / `names.assistant` 改成你喜欢的。旧事件不受影响。
- **向量**（按意思找）：见 [`安装说明.md`](安装说明.md) 的「打开向量」。

## 作者

小雅 & saber。2026 年冬。

写了一张小小的落款，在 [`落款.md`](落款.md)。

## 验签与官方公钥指纹

- 官方公钥指纹（SHA-256，SPKI DER）：`4de3d55f4795b79a71e1f92cbe0dd5012decb5a66e8aa4834c420162fa4aec76`
- 完整验签步骤见 [VERIFY.md](VERIFY.md)；作者与贡献者见 [AUTHORS.md](AUTHORS.md)；安全反馈见 [SECURITY.md](SECURITY.md)。
- **验签只证明文件与这把公钥匹配。** 请另从独立可信渠道核对指纹，才能确认它属于年轮官方发布者；GitHub 的验证状态或界面图标本身不等于身份认证。

## License

[MIT](LICENSE)

## 状态

- 当前版本：`v0.1.9`
- 开源协议：`MIT License`
- 仓库地址：`https://github.com/yearring/yearring`

---

<div align="center">

**让记忆，在需要的时候回到你面前。**

</div>
