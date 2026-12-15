#!/usr/bin/env node
// 验签.mjs —— 核对这些文件是不是年轮当初那一份，并验证署名
//
// 用法：node 验签.mjs
//   1) 按 署名.sha256 逐个文件重算 sha256
//   2) 用仓库里的公钥 yearring-ed25519.pub.pem 验证 署名.sig 对 署名.sha256 的 Ed25519 签名

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAN = path.join(HERE, '署名.sha256');
const SIG = path.join(HERE, '署名.sig');
const PUB = path.join(HERE, 'yearring-ed25519.pub.pem');

let bad = 0, n = 0;
for (const l of fs.readFileSync(MAN, 'utf8').split('\n')) {
  if (!l.trim()) continue;
  n++;
  const i = l.indexOf('  ');
  if (i < 0) { bad++; continue; }
  const h = l.slice(0, i), rel = l.slice(i + 2);
  const p = path.join(HERE, rel);
  if (!fs.existsSync(p)) { console.log('缺失  ' + rel); bad++; continue; }
  const got = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  if (got !== h) { console.log('改动  ' + rel); bad++; }
}
console.log('文件：' + n + ' 个 —— ' + (bad ? bad + ' 个对不上 ❌' : '全部对得上 ✅'));

const pub = crypto.createPublicKey(fs.readFileSync(PUB, 'utf8'));
const sig = Buffer.from(fs.readFileSync(SIG, 'utf8').trim(), 'base64');
const ok = crypto.verify(null, fs.readFileSync(MAN), pub, sig);
console.log('署名（Ed25519）：' + (ok ? '有效 ✅' : '无效 ❌'));
if (bad || !ok) process.exit(1);
