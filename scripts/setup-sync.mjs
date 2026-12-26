#!/usr/bin/env node
// setup-sync.mjs — explicit-consent Windows scheduled sync for Yearring v0.2.0 (first slice).
// Usage: node scripts/setup-sync.mjs status|install|remove|run [--root DATA] [--sessions DIR] [--yes] [--dry-run]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defaultDataRoot } from './paths.mjs';
const HERE=path.dirname(fileURLToPath(import.meta.url));
const arg=(k,d)=>{const i=process.argv.indexOf('--'+k);return i>=0&&process.argv[i+1]?process.argv[i+1]:d;};
let CMD='status';
const _cmds=new Set(['status','install','remove','run']), _flags=new Set(['--yes','--dry-run']), _vals=new Set(['--root','--sessions']); let _ncmd=0;
for(let i=2;i<process.argv.length;i++){let a=process.argv[i]; if(_cmds.has(a)){if(++_ncmd>1){console.error('只能给一个命令');process.exit(2);} CMD=a;continue;} if(_flags.has(a))continue; if(_vals.has(a)){let v=process.argv[i+1]; if(v===undefined||v===''||v.startsWith('--')){console.error('参数缺值：'+a);process.exit(2);} i++;continue;} console.error('未知参数：'+a);process.exit(2);}
const ROOT=arg('root',defaultDataRoot());
const SESSIONS=arg('sessions',path.join(process.env.DSH_HOME||path.join(os.homedir(),'.dsh'),'sessions'));
const DRY=process.argv.includes('--dry-run'), YES=process.argv.includes('--yes');
const SF=path.join(ROOT,'sync-schedule.json');
function loadSchedule(){
  let text;
  try { text = fs.readFileSync(SF, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { value: { enabledByUser: false, state: 'manual' }, missing: true }; return { invalid: true, error: String(e.message || e) }; }
  try { return { value: JSON.parse(text) }; } catch (e) { return { invalid: true, error: String(e.message || e) }; }
}
const ld = loadSchedule();
if (ld.invalid) { console.error('sync-schedule.json 无法读取或解析，状态未知；不自动安装/删除。'); process.exit(1); }
let s = ld.value;
function save(s){fs.mkdirSync(ROOT,{recursive:true});let tmp=SF+'.tmp-'+process.pid;fs.writeFileSync(tmp,JSON.stringify(s,null,2)+'\n','utf8');fs.renameSync(tmp,SF);}
function q(name){let r=cp.spawnSync('schtasks.exe',['/Query','/TN',name,'/XML'],{encoding:'buffer',timeout:30000}); if(r.stdout) r.stdout=new TextDecoder('gbk').decode(r.stdout); return r;}
function explicitMissing(name){let r=cp.spawnSync('schtasks.exe',['/Query','/TN',name,'/XML'],{encoding:'buffer',timeout:15000});if(r.error)return false;let e=new TextDecoder('gbk').decode(r.stderr||Buffer.alloc(0))+' '+new TextDecoder('gbk').decode(r.stdout||Buffer.alloc(0));return r.status!==0&&/系统找不到指定的文件|cannot find the file specified|does not exist|not exist|没有与指定/i.test(e);}
function currentSid(){const r=cp.spawnSync('whoami.exe',['/user','/fo','csv','/nh'],{encoding:'buffer',timeout:15000});if(r.error||r.status!==0)return null;const m=new TextDecoder('gbk').decode(r.stdout||Buffer.alloc(0)).match(/S-1-[0-9-]+/);return m?m[0]:null;}
function inspectTask(name,id,expectedSha){
  const all=cp.spawnSync('schtasks.exe',['/Query','/FO','CSV','/NH'],{encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024});
  if(all.error||all.status!==0)return {state:'unknown'};
  if(!String(all.stdout).includes(name))return explicitMissing(name)?{state:'missing'}:{state:'unknown'};
  const x=q(name);
  if(x.error||x.status!==0)return {state:'unknown'};
  const xml=String(x.stdout);
  const expect = path.join(ROOT, 'sync-task-'+id+'.cmd').replace(/\//g, '\\');
  if(!id)return {state:'foreign'};
  const exs=[...xml.matchAll(/<Exec>([\s\S]*?)<\/Exec>/g)];
  if(exs.length!==1)return {state:'foreign'};
  const ex=exs[0][1];
  const cmd=(ex.match(/<Command>([\s\S]*?)<\/Command>/)||[])[1]||'';
  const norm=cmd.trim().replace(/^"|"$/g,'').replace(/\//g,'\\');
  const args=(ex.match(/<Arguments>([\s\S]*?)<\/Arguments>/)||[])[1]||'';
  if(norm!==expect||args.trim()!=='')return {state:'foreign'};
  if(!fs.existsSync(expect))return {state:'foreign'};
  const pm=(xml.match(/<Principals>([\s\S]*?)<\/Principals>/)||[])[1]||'';
  const uid=(pm.match(/<UserId>([\s\S]*?)<\/UserId>/)||[])[1]||'';
  const whoSid=currentSid(); if(!whoSid)return {state:'unknown'}; if(uid.trim()!==whoSid)return {state:'foreign'};
  if(expectedSha){let ah=crypto.createHash('sha256').update(fs.readFileSync(expect)).digest('hex');if(ah!==expectedSha)return {state:'foreign'};}
  const trig=(xml.match(/<Triggers>([\s\S]*?)<\/Triggers>/)||[])[1]||'';
  if(!trig.trim())return {state:'unknown'};
  if(/<Settings>[\s\S]*?<Enabled>false<\/Enabled>/i.test(xml)||/<Enabled>false<\/Enabled>/i.test(trig))return {state:'disabled'};
  return {state:'installed'};
}
function runTask(name){return cp.spawnSync('schtasks.exe',['/Run','/TN',name],{encoding:'utf8',timeout:30000});}
if(CMD==='status'){let ins=s.taskName?inspectTask(s.taskName,s.installId,s.wrapperSha256):{state:'manual'};let state=(s.enabledByUser?ins.state:'manual');console.log(JSON.stringify({enabledByUser:!!s.enabledByUser,state,taskName:s.taskName||null,installId:s.installId||null,lastTaskAttemptAt:s.lastTaskAttemptAt||null,lastTaskSuccessAt:s.lastTaskSuccessAt||null,lastTaskResultCode:s.lastTaskResultCode??null},null,2));}
else if(CMD==='install'){if(!YES){console.error('未安装：请先向用户说明读取 DSH 会话、写入年轮数据、每 30 分钟、可移除；用户明确同意后带 --yes 重跑。');process.exit(1);} if(s.enabledByUser){console.log('已由用户启用：'+s.taskName);process.exit(0);} let id=s.installId||crypto.randomBytes(4).toString('hex'); let name='YearringSync-'+id; let ins=inspectTask(name,id); if(ins.state==='unknown'){console.error('无法确认现有任务状态，不安装。');process.exit(2);} if(ins.state!=='missing'){console.error('已有同名任务（'+ins.state+'），不覆盖。');process.exit(2);} let wrapper=path.join(ROOT,'sync-task-'+id+'.cmd'); if(!DRY){fs.mkdirSync(ROOT,{recursive:true});const bs=(s)=>'"'+String(s).replace(/\//g,'\\')+'"';fs.writeFileSync(wrapper,'@echo off\r\nchcp 65001 >nul\r\n'+bs(process.execPath)+' '+bs(path.join(HERE,'setup-sync.mjs'))+' run --root '+bs(ROOT)+' --sessions '+bs(SESSIONS)+'\r\n','utf8');} let tr='"'+wrapper+'"'; let r=DRY?{status:0}:cp.spawnSync('schtasks.exe',['/Create','/SC','MINUTE','/MO','30','/TN',name,'/TR',tr],{encoding:'utf8',timeout:30000}); if(r.status!==0){console.error('安装计划任务失败，自动同步不可用：'+(r.stderr||r.stdout||'').slice(0,200));process.exit(2);} s={enabledByUser:true,state:'installed',taskName:name,installId:id,taskWrapper:wrapper,wrapperSha256:DRY?null:crypto.createHash('sha256').update(fs.readFileSync(wrapper)).digest('hex'),createdAt:new Date().toISOString()}; if(!DRY)save(s); console.log((DRY?'（dry-run）会创建 ':'已创建 ')+name+'，每30分钟一次；将立即请求运行一次。'); if(!DRY){let rr=runTask(name);console.log(rr.status===0?'已请求运行一次（结果稍后看 status / health.mjs）':'任务已创建但首次运行请求失败。');} }
else if(CMD==='remove'){
 const cur=s;
 if(!cur.enabledByUser||!cur.taskName){console.log('未启用自动同步，无需移除。');process.exit(0);}
 let ins=inspectTask(cur.taskName,cur.installId,cur.wrapperSha256);
 if(ins.state==='unknown'){console.error('无法确认任务状态；不做修改。');process.exit(2);}
 if(ins.state==='foreign'){console.error('同名任务不属于本安装ID：不删。');process.exit(2);}
 if(ins.state!=='missing'&&!DRY){
   let r=cp.spawnSync('schtasks.exe',['/Delete','/TN',cur.taskName,'/F'],{encoding:'utf8'});if(r.status!==0){console.error('删除计划任务失败。');process.exit(2);}
   let ins2=inspectTask(cur.taskName,cur.installId,cur.wrapperSha256); if(ins2.state!=='missing'){console.error('删除后任务仍在或无法确认：未宣称已移除。');process.exit(2);}
 }
 let expW=path.join(ROOT,'sync-task-'+cur.installId+'.cmd'); let idOk=!!cur.installId&&/^[0-9a-fA-F]{8}$/.test(cur.installId); if(idOk&&cur.taskWrapper&&path.resolve(cur.taskWrapper)===path.resolve(expW)&&fs.existsSync(expW)){let curSha=crypto.createHash('sha256').update(fs.readFileSync(expW)).digest('hex'); if(cur.wrapperSha256&&curSha===cur.wrapperSha256){if(!DRY)fs.unlinkSync(expW);} else console.log('包装器被改过或没有记录哈希：保留，不删。');} else if(fs.existsSync(String(cur.taskWrapper||''))) console.log('记录路径与重算路径不一致或 installId 不合法：保留包装器。');
 s={...cur,enabledByUser:false,state:'manual'}; if(!DRY)save(s); console.log(DRY?'（dry-run）将移除本实例的自动同步调度；未做任何改动。':'已移除本实例的自动同步调度；记忆和索引未动。');
}
else if(CMD==='run'){
  if(DRY){console.log('（dry-run）run：只读检查，不启动同步子进程，不写状态。');process.exit(0);}
  let before=s; let rec={...before,lastTaskAttemptAt:new Date().toISOString()}; save(rec);
  let args=[path.join(HERE,'sync-all.mjs'),'--root',ROOT,'--sessions',SESSIONS,'--source','scheduled','--no-update-check'];
  let r=cp.spawnSync(process.execPath,args,{encoding:'utf8',timeout:0}); let code=r.status; if(code===null)code=-1;
  let latestLd=loadSchedule(); if(latestLd.invalid){console.error('同步后无法读取调度状态：不回写本轮结果。');process.exit(1);}
  let latest=latestLd.value;
  if(!latest.enabledByUser||latest.installId!==before.installId||latest.createdAt!==before.createdAt){console.error('同步期间调度被移除或更换；不写本轮结果。');process.exit(code===3?0:code);}
  let after={...latest,lastTaskResultCode:code};
  if(code===0){after.lastTaskSuccessAt=new Date().toISOString(); after.lastTaskFailures=0;}
  else if(code!==3){after.lastTaskFailures=(rec.lastTaskFailures||0)+1;}
  save(after); process.exit(code===3?0:code);
}
