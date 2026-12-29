import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {unpushedWarning,watchDeploy} from '../src/repo-state.mjs';
import {createGitHubTool} from '../src/github-tools.mjs';

test('unpushed work is reported; a pushed change restarts an idle service; publish rebases',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'repo-state-'));
 const git=(cwd,...a)=>execFileSync('git',['-C',cwd,'-c','user.name=t','-c','user.email=t@t',...a],{stdio:'pipe'});
 const live=join(dir,'live'),other=join(dir,'other'),bare=join(dir,'bare.git');
 try {
  execFileSync('git',['init','-q','--bare','-b','main',bare]);execFileSync('git',['clone','-q',bare,live],{stdio:'pipe'});
  writeFileSync(join(live,'a'),'1');git(live,'add','-A');git(live,'commit','-qm','a');git(live,'push','-q','-u','origin','HEAD:main');
  let restarts=0,busy=true;
  const timer=await watchDeploy(live,{idle:()=>!busy,restart:()=>restarts++,interval:20,exec:async()=>''});
  assert.equal(await unpushedWarning(live),'');
  execFileSync('git',['clone','-q',bare,other],{stdio:'pipe'});writeFileSync(join(other,'b'),'2');git(other,'add','-A');git(other,'commit','-qm','b');git(other,'push','-q');
  writeFileSync(join(live,'c'),'3');assert.match(await unpushedWarning(live),/1 changed files/);
  const tool=createGitHubTool({cwd:dir,localRepositories:{'schumannd/x':live},run:async(c,a)=>a.includes('get-url')?'git@github.com:schumannd/x.git':execFileSync(c,a,{stdio:'pipe'}).toString().trim()});
  const published=await tool({tool:'github_repository',arguments:{action:'publish',repository:'schumannd/x',message:'c'}});
  assert.equal(published.success,true,published.contentItems[0].text);
  assert.equal(await unpushedWarning(live),'');
  await sleep(200);assert.equal(restarts,0);
  busy=false;for(let i=0;i<200&&!restarts;i++)await sleep(100);clearInterval(timer);assert.ok(restarts>0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('a publish conflict is resolved in the files and published without losing either side',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'repo-conflict-'));
 const git=(cwd,...a)=>execFileSync('git',['-C',cwd,'-c','user.name=t','-c','user.email=t@t',...a],{stdio:'pipe'}).toString();
 const live=join(dir,'live'),other=join(dir,'other'),bare=join(dir,'bare.git');
 try {
  execFileSync('git',['init','-q','--bare','-b','main',bare]);execFileSync('git',['clone','-q',bare,live],{stdio:'pipe'});
  writeFileSync(join(live,'a'),'base\n');git(live,'add','-A');git(live,'commit','-qm','base');git(live,'push','-q','-u','origin','HEAD:main');
  execFileSync('git',['clone','-q',bare,other],{stdio:'pipe'});writeFileSync(join(other,'a'),'theirs\n');git(other,'commit','-qam','theirs');git(other,'push','-q');
  writeFileSync(join(live,'a'),'mine\n');
  const tool=createGitHubTool({cwd:dir,localRepositories:{'schumannd/x':live},run:async(c,a)=>a.includes('get-url')?'git@github.com:schumannd/x.git':execFileSync(c,a,{stdio:'pipe'}).toString().trim()});
  const publish=()=>tool({tool:'github_repository',arguments:{action:'publish',repository:'schumannd/x',message:'mine'}});
  assert.match((await publish()).contentItems[0].text,/Merge conflict with newer work in: a/);
  assert.match((await publish()).contentItems[0].text,/Conflict markers remain/);
  writeFileSync(join(live,'a'),'theirs and mine\n');
  const done=await publish();assert.equal(done.success,true,done.contentItems[0].text);
  assert.equal(git(bare,'show','main:a'),'theirs and mine\n');
  assert.equal(git(bare,'log','--format=%s','main'),'mine\ntheirs\nbase\n');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
