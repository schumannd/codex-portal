import assert from 'node:assert/strict';
import test from 'node:test';
import {urgentCaller} from '../src/urgent-call.mjs';

test('urgent calls use a short Twilio call to the configured recipient', async () => {
  const env = {
    URGENT_CALL_FROM: '+12025550100',
    URGENT_CALL_TO: '+12025550101',
    TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32),
    TWILIO_API_KEY: 'SK' + '2'.repeat(32),
    TWILIO_API_SECRET: 'test-secret'
  };
  const requests = [];
  const call = urgentCaller(env, async (url, options) => {
    requests.push({url, options});
    return new Response(null, {status: 201});
  });
  assert.equal(urgentCaller({}), undefined);
  await call('Check Telegram & Steam.');
  assert.equal(requests.length, 1);
  const [{url, options}] = requests;
  assert.equal(url, `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls.json`);
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.authorization, 'Basic ' + Buffer.from(`${env.TWILIO_API_KEY}:test-secret`).toString('base64'));
  assert.deepEqual(Object.fromEntries(options.body), {
    From: env.URGENT_CALL_FROM,
    To: env.URGENT_CALL_TO,
    Timeout: '5',
    TimeLimit: '10',
    Twiml: '<Response><Say>Check Telegram &amp; Steam.</Say><Hangup/></Response>'
  });
});
