import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {authorizedMessage,openTelegramStore,rotationDue} from '../src/telegram-store.mjs';
import {chunks,mergeMemory,telegramUsers,mayRestart} from '../src/telegram.mjs';
const users=new Map([[1,'tg-david'],[2,'tg-saf'],[3,'tg-dad']]);
const update=(id,user=1,type='private')=>({update_id:id,message:{from:{id:user},chat:{id:user,type},text:'hello'}});
test('Telegram permits only approved users in private chats',()=>{
 assert.ok(authorizedMessage(update(1),users));
 assert.ok(authorizedMessage(update(2,3),users));
 assert.equal(authorizedMessage(update(2,4),users),null);
 assert.equal(authorizedMessage(update(3,1,'group'),users),null);
 const spoof=update(4);spoof.message.chat.id=2;assert.equal(authorizedMessage(spoof,users),null);
});
test('durable inbox deduplicates updates, resumes work, and separates sessions and memory',()=>{
 const dir=mkdtempSync(join(tmpdir(),'telegram-test-'));let s=openStore(dir);
 try {
 let tg=openTelegramStore(s,users);tg.ingest([update(10),update(11,2),update(12,3),update(13,4)]);tg.ingest([update(10)]);
 assert.equal(tg.pending().length,3);assert.equal(tg.offset(),14);
 const a=tg.sessionFor(1),b=tg.sessionFor(2);assert.notEqual(a.account,b.account);assert.notEqual(a.session,b.session);
 const dad=tg.sessionFor(3);assert.notEqual(dad.account,b.account);assert.notEqual(dad.session,b.session);
 s.run("UPDATE telegram_inbox SET status='running' WHERE id=10");s.db.close();s=openStore(dir);tg=openTelegramStore(s,users);
 assert.equal(tg.pending().find(j=>j.id===10).status,'pending');
 tg.commitMemory(1,'David fact\n');assert.equal(tg.state(2).memory,'');assert.equal(readFileSync(tg.exportMemory(1),'utf8'),'David fact\n');
 assert.equal(s.get('SELECT closed FROM sessions WHERE id=?',a.session).closed,1);assert.notEqual(tg.sessionFor(1).session,a.session);
 }finally{s.db.close();rmSync(dir,{recursive:true,force:true});}
});
test('automatic rotation requires both configured conditions',()=>{
 const s={session:'x',messages:5,lastMessage:100};assert.equal(rotationDue(s,200,50,5),true);assert.equal(rotationDue(s,120,50,5),false);assert.equal(rotationDue(s,200,50,6),false);assert.equal(rotationDue(s,200,0,5),false);
});
test('memory appends until exceeding 2000 lines, then requires a summary of at most 100 lines',async()=>{
 assert.equal(await mergeMemory('old','new',()=>assert.fail()),'old\n\nnew\n');
 let called=false;const result=await mergeMemory('fact\n'.repeat(2000),'new',async text=>{called=true;assert.ok(text.includes('new'));return 'compressed';});assert.ok(called);assert.equal(result,'compressed\n');
 await assert.rejects(mergeMemory('fact\n'.repeat(2000),'new',async()=>('too long\n'.repeat(101))),/1–100/);
});
test('Telegram reply chunks retain Unicode characters',()=>{const text='a😀'.repeat(3000);const parts=chunks(text);assert.equal(parts.join(''),text);assert.ok(parts.every(p=>p.length<=3500&&!/[\uD800-\uDBFF]$/.test(p)));});

test('only the configured David ID can request a host reboot',()=>{
 const env={TELEGRAM_DAVID_ID:'1',TELEGRAM_SAF_ID:'2',TELEGRAM_DAD_ID:'3'};
 const accounts=telegramUsers(env);
 assert.deepEqual([...accounts.values()].map(account=>account.role),['admin','regular','regular']);
 assert.equal(telegramUsers({...env,TELEGRAM_DAD_ID:undefined}).size,2);
 assert.throws(()=>telegramUsers({...env,TELEGRAM_DAD_ID:'1'}),/distinct/);
 assert.equal(mayRestart(accounts,1,'/restart',true),true);
 for(const user of [2,3,4])assert.equal(mayRestart(accounts,user,'/restart',true),false);
 assert.equal(mayRestart(accounts,1,'/restart',false),false);
 assert.equal(mayRestart(accounts,1,'/restart extra',true),false);
});

test('isolation retires legacy Telegram context once without changing David’s chat',()=>{
 const dir=mkdtempSync(join(tmpdir(),'telegram-isolation-'));
 const store=openStore(dir);
 try {
  const tg=openTelegramStore(store,users);
  tg.commitMemory(1,'admin memory');
  tg.commitMemory(2,'legacy memory');
  const old=tg.sessionFor(2);
  tg.ingest([update(10,2),update(11,2)]);
  store.run("UPDATE telegram_inbox SET status='ready',reply='legacy reply' WHERE user=2");
  store.run('UPDATE telegram_inbox SET sent=1 WHERE id=11');
  tg.isolateMemory(2,5);
  assert.equal(tg.state(2).memory,'');
  assert.equal(tg.state(2).session,null);
  assert.equal(store.get('SELECT closed FROM sessions WHERE id=?',old.session).closed,1);
  assert.equal(store.get('SELECT value FROM telegram_settings WHERE key=?','isolated-memory:5:2').value,'legacy memory');
  assert.deepEqual(tg.pending().map(({id,status,reply})=>({id,status,reply})),[{id:10,status:'pending',reply:null}]);
  assert.equal(tg.state(1).memory,'admin memory');
  tg.commitMemory(2,'isolated memory');
  tg.isolateMemory(2,5);
  assert.equal(tg.state(2).memory,'isolated memory');
 }finally{store.db.close();rmSync(dir,{recursive:true,force:true});}
});
