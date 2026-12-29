import test from 'node:test';
import assert from 'node:assert/strict';
import {pick,codexLeft,claudeLeft} from '../src/allowance.mjs';

test('the subscription with more allowance left wins, ties go to Codex',()=>{
  assert.equal(pick({codex:0,claude:40}),'claude');
  assert.equal(pick({codex:70,claude:40}),'codex');
  assert.equal(pick({codex:40,claude:40}),'codex');
  assert.equal(pick({codex:null,claude:10}),'claude');
  assert.equal(pick({codex:10,claude:null}),'codex');
  assert.equal(pick({codex:0,claude:0}),'codex');
});
test('voice notes stay with Codex while it has any allowance',()=>{
  assert.equal(pick({codex:3,claude:90},{audio:true}),'codex');
  assert.equal(pick({codex:0,claude:90},{audio:true}),'claude');
});
test('the tightest window counts and passed windows are empty',()=>{
  const now=1_000_000_000_000,later=now/1000+60;
  assert.equal(codexLeft({rateLimits:{primary:{usedPercent:20,resetsAt:later},secondary:{usedPercent:100,resetsAt:later}}},now),0);
  assert.equal(codexLeft({rateLimits:{primary:{usedPercent:100,resetsAt:now/1000-60},secondary:{usedPercent:30,resetsAt:later}}},now),70);
  assert.equal(claudeLeft({five_hour:{utilization:10,resets_at:new Date(now+60000).toISOString()},seven_day:{utilization:55,resets_at:new Date(now+60000).toISOString()}},now),45);
  assert.throws(()=>claudeLeft({},now));
});
