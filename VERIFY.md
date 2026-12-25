# 年轮发布包验签说明

这份说明对应 v0.1.8 的发布资产。

**先读这句：** 验签只证明“这份文件与这把公钥匹配”。要相信这把公钥属于年轮的发布者，还必须在独立可信的渠道核对下面的指纹。SHA-256 和 GitHub 的 Immutable Release 都不能单独证明作者身份。

- 发布者公钥：`yearring-ed25519.pub.pem`
- 官方公钥指纹（SHA-256，SPKI DER）：`4de3d55f4795b79a71e1f92cbe0dd5012decb5a66e8aa4834c420162fa4aec76`

## 先独立核对指纹

从独立于本发布包的渠道（例如你此前已经信任的仓库历史 / 发布页面）核对指纹。不要只因为包里的 README 写了这个指纹，就认为它可信。

用 Node.js（22.15+）计算公钥指纹：

```powershell
node -e "const c=require('node:crypto'),f=require('node:fs'); const k=c.createPublicKey(f.readFileSync('yearring-ed25519.pub.pem')); console.log(c.createHash('sha256').update(k.export({type:'spki',format:'der'})).digest('hex'))"
```

应得到：`4de3d55f4795b79a71e1f92cbe0dd5012decb5a66e8aa4834c420162fa4aec76`

## 1. 核对压缩包的 SHA-256

Windows PowerShell:

```powershell
Get-FileHash .\yearring-seed-v0.1.8.zip -Algorithm SHA256
```

Linux:

```bash
sha256sum -c SHA256SUMS
```

## 2. 验证 ZIP 的独立签名（较新的 v0.1.8 发布）

需要三个文件放在同一目录：`yearring-seed-v0.1.8.zip`、`yearring-seed-v0.1.8.zip.sig`、`yearring-ed25519.pub.pem`。

- `yearring-seed-v0.1.8.zip.sig` 是 **Base64 文本**（不是二进制），签的对象是 **ZIP 文件的原始字节**，不是它的哈希值。

```powershell
node -e "const c=require('node:crypto'),f=require('node:fs'); const ok=c.verify(null,f.readFileSync('yearring-seed-v0.1.8.zip'),c.createPublicKey(f.readFileSync('yearring-ed25519.pub.pem')),Buffer.from(f.readFileSync('yearring-seed-v0.1.8.zip.sig','utf8'),'base64')); console.log(ok?'ZIP 签名有效 ✅':'ZIP 签名无效 ❌'); process.exit(ok?0:1)"
```

## 3. 解出包后逐文件核对

解压后，在解出的文件夹里运行：

```powershell
node 验签.mjs
```

它会按 `署名.sha256` 逐一核对文件，并用包里的 `yearring-ed25519.pub.pem` 验证 `署名.sig` 对 `署名.sha256` 的 Ed25519 签名。

## 失败时

任何一步不对，先停下，不要运行包里的脚本；把文件、步骤和错误信息保留下来。不要在这类报告里贴你的聊天原文、私人记忆或私钥。
