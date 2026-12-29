import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {claudeSignIn,signInEnd,signInNotifier,SIGN_IN_COMMAND} from '../src/claude-signin.mjs';

const now=Date.parse('2026-12-29T12:00:00Z'),DAY=86400000;
const valid={accessToken:'a',expiresAt:now+3600000};
const says=output=>async()=>({ok:true,output});
const check=options=>claudeSignIn({now,read:()=>valid,usage:async()=>200,command:says(''),...options});

test('a missing or rejected sign-in asks for a new one, passing faults do not',async()=>{
  assert.equal((await check({read:()=>{throw Object.assign(Error(),{code:'ENOENT'});}})).state,'signin');
  assert.equal((await check({read:()=>undefined})).state,'signin');
  assert.equal((await check({usage:async()=>401})).state,'signin');
  const expired={read:()=>({accessToken:'a',expiresAt:now-1})};
  assert.equal((await check({...expired,command:async()=>({ok:false,output:'Not logged in · Please run /login'})})).state,'signin');
  assert.equal((await check({...expired,command:async()=>({ok:false,output:'network unreachable'})})).state,'unknown');
  assert.equal((await check({usage:async()=>{throw Error('offline');}})).state,'unknown');
  assert.equal((await check({})).state,'ok');
});
test('the end of a sign-in is announced three days ahead',async()=>{
  const line=days=>`Login: claude.ai\nSign-in ends: between ${new Date(now+days*DAY).toISOString().slice(0,10)} and 2027-03-01 (2027-03-01T00:00:00.000Z)`;
  assert.equal((await check({command:says(line(30))})).state,'ok');
  assert.equal((await check({command:says(line(2))})).state,'soon');
  assert.equal(signInEnd('Warning: this sign-in may have ended between x',now),now);
  assert.equal(signInEnd('Login: claude.ai',now),null);
});
test('the notice is sent once, repeated daily and reset by a good sign-in',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'signin-'));
  try {
    const sent=[];let state='signin',time=now;
    const options={stateFile:join(dir,'notice.json'),check:async()=>({state}),notify:async text=>sent.push(text),now:()=>time};
    await signInNotifier(options)();await signInNotifier(options)();
    assert.equal(sent.length,1);assert.ok(sent[0].includes(SIGN_IN_COMMAND));
    time+=DAY;await signInNotifier(options)();assert.equal(sent.length,2);
    state='unknown';await signInNotifier(options)();
    state='ok';await signInNotifier(options)();
    state='signin';await signInNotifier(options)();assert.equal(sent.length,3);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
