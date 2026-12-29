import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execute=promisify(execFile);
const run=async(command,args,cwd)=>(await execute(command,args,{cwd,timeout:300000,maxBuffer:4*1024*1024})).stdout.trim();
const git=(path,...args)=>run('git',['-c','core.hooksPath=/dev/null','-C',path,...args]);

// A line for the reply when work is still only on the server.
export async function unpushedWarning(path) {
 try {
  const files=(await git(path,'status','--porcelain')).split('\n').filter(Boolean).length;
  const commits=Number(await git(path,'rev-list','--count','@{u}..HEAD'));
  if(!files&&!commits)return '';
  return `\n\n⚠️ Not pushed yet: ${path} (${files} changed files, ${commits} local commits). Reply "cont push it".`;
 }catch{return '';}
}

// Deploys a pushed change of the running repository: once HEAD has moved to a clean,
// pushed commit that passes the checks and nothing is in progress, restart the service.
export async function watchDeploy(path,{idle,restart,interval=30000,exec=run}) {
 const head=()=>git(path,'rev-parse','HEAD');
 let started;try{started=await head();}catch{return null;}
 let checking=false,rejected;
 const timer=setInterval(async()=>{
  if(checking||!idle())return;checking=true;
  try {
   const now=await head();
   if(now===started||now===rejected||now!==await git(path,'rev-parse','origin/main')||await git(path,'status','--porcelain'))return;
   try {
    if(await git(path,'diff','--name-only',started,now,'--','package-lock.json'))await exec('npm',['ci','--omit=dev','--silent'],path);
    await exec('npm',['run','check','--silent'],path);
   }catch(e){rejected=now;console.error(`Not restarting into ${now}: ${e.message}`);return;}
   if(idle())restart();
  }catch(e){console.error(`Deploy check failed: ${e.message}`);}finally{checking=false;}
 },interval);
 timer.unref();return timer;
}
