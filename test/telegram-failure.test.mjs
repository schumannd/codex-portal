import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {once} from 'node:events';
import {openStore} from '../src/store.mjs';

// Runs the bot against a real portal and a Codex whose turns fail; returns what the chat saw.
const runner=`
import {main} from './src/telegram.mjs';
const shown=[];let polled=false;
globalThis.fetch=async(url,options={})=>{
 const method=String(url).split('/').at(-1),body=JSON.parse(options.body||'{}');let result={message_id:100+shown.length};
 if(method==='getMe')result={username:'failure_test'};
 else if(method==='getWebhookInfo')result={url:''};
 else if(method==='getUpdates'){
  await new Promise(r=>setTimeout(r,30));
  result=polled?[]:[{update_id:1,message:{from:{id:1},chat:{id:1,type:'private'},message_id:1,date:1700000000,text:'failing smoke test'}}];polled=true;
 } else {
  shown.push(body.text);
  if(body.text.startsWith("I couldn't"))setTimeout(()=>process.kill(process.pid,'SIGTERM'),300);
 }
 return Response.json({ok:true,result});
};
await main({retryDelay:100});console.log('RESULT '+JSON.stringify(shown));
`;
async function failingTurn(used) {
  const dir=mkdtempSync(join(tmpdir(),'telegram-failure-'));
  const env={...process.env,PORT:'0',HOME:dir,CLAUDE_CONFIG_DIR:join(dir,'claude'),DATA_DIR:dir,LLM_API_SOCKET:join(dir,'api.sock'),CODEX_HOME:join(dir,'codex'),CODEX_BIN:resolve('test/fake-codex.mjs'),DAVIDS_BRAIN_DIR:'',FAKE_CODEX_USED:String(used),TELEGRAM_TOKEN:'fake-token',TELEGRAM_DAVID_ID:'1',TELEGRAM_SAF_ID:'2'};
  const children=[];
  const start=args=>{const child=spawn(process.execPath,args,{env,stdio:['ignore','pipe','pipe']});children.push(child);child.output='';child.stdout.on('data',b=>child.output+=b);child.stderr.on('data',b=>child.output+=b);return child;};
  try {
    // Signing in is only simulated by the file's absence or presence; here Claude is signed out.
    const portal=start(['src/server.mjs']);
    for(let i=0;i<200&&!portal.output.includes('listening');i++)await new Promise(r=>setTimeout(r,20));
    const bot=start(['--input-type=module','-e',runner]);
    const timeout=setTimeout(()=>bot.kill('SIGKILL'),10000);const [code]=await once(bot,'exit');clearTimeout(timeout);
    assert.equal(code,0,bot.output);
    const shown=JSON.parse(bot.output.split('\n').find(line=>line.startsWith('RESULT ')).slice(7));
    const store=openStore(dir);
    try{return {shown,job:store.get('SELECT status FROM telegram_inbox WHERE id=1').status,turns:store.get("SELECT count(*) AS n FROM events WHERE payload LIKE '%portal/prompt%'").n};}finally{store.db.close();}
  } finally {
    for(const child of children)if(child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await once(child,'exit');}
    rmSync(dir,{recursive:true,force:true});
  }
}
test('with no allowance anywhere the sender is told why at once',async()=>{
  const {shown,job,turns}=await failingTurn(100);
  assert.equal(shown.at(-1),"I couldn't answer that. Codex has no allowance left and Claude is not signed in on the server. Please send it again later.");
  assert.equal(job,'done');assert.equal(turns,1);
});
test('a turn that keeps failing is given up after three attempts',async()=>{
  const {shown,job,turns}=await failingTurn(10);
  assert.equal(shown.at(-1),"I couldn't answer that. The request kept failing on the server. Please send it again later.");
  assert.equal(job,'done');assert.equal(turns,3);
});
