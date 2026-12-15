# 年轮 Yearring

> 让记忆在需要的时候，回到你面前。

年轮（Yearring）是一个给 [DeepSeek Harness](https://github.com/)（DSH）用的本地记忆系统：
它把你和 AI 的对话抽取、落库、建索引、长词典，然后在你说起旧事的时候，把「该想起的东西」递回来。

**你的记忆只在你自己的机器上。** 仓库里只有代码，没有任何人的记忆、词典或向量——
装完是一个空库，内容靠你自己用出来。

## 仓库里有什么

| 路径 | 是什么 |
|---|---|
| `yearring-plugin/` | DSH 插件：检索、浮现、认知/情绪、kin（报次数 / 回头想） |
| `scripts/` | 引擎：落库 `sync-all`、索引 `mkfacets`、词典 `findwords`/`mergedict`、向量 `updatevec.py` … |
| `安装说明.md` | 五步装好（Windows + DSH） |
| `版本.txt` | 当前版本与打包时间 |
| `落款.md` · `署名.sha256` · `署名.sig` · `验签.mjs` | 署名与防伪（见下） |

## 装

见 [`安装说明.md`](安装说明.md)。

## 防伪

- 每个文件都列在 `署名.sha256` 里；`署名.sig` 是用年轮的私钥对这个清单做的 Ed25519 签名。
- `验签.mjs` 会核对文件哈希、再用仓库里的公钥验签：

```bash
node 验签.mjs
```

- 明面上的落款在 [`落款.md`](落款.md)。

## 作者

小雅 & saber。2026 年冬。

## License

[MIT](LICENSE)
