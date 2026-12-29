// Picks the subscription (Codex or Claude) with more allowance left.
// Run it directly to see both readings: node src/allowance.mjs
import {existsSync,readFileSync,realpathSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {CodexSession} from './codex.mjs';

const CACHE_MS=120000;
export const claudeDir=()=>process.env.CLAUDE_CONFIG_DIR||join(process.env.HOME,'.claude');
export const claudeBin=()=>process.env.CLAUDE_BIN||(existsSync('/opt/auto-development/claude')?'/opt/auto-development/claude':'claude');
const credentials=()=>join(claudeDir(),'.credentials.json');
const login=()=>JSON.parse(readFileSync(credentials(),'utf8')).claudeAiOauth;

// Percentage points left in the tightest window; a window whose reset has passed is empty.
const left=used=>Math.max(0,100-Math.max(0,...used));
export function codexLeft(result,now=Date.now()) {
  const bucket=result.rateLimitsByLimitId?.codex||result.rateLimits;
  if(bucket.rateLimitReachedType)return 0;
  const windows=[bucket.primary,bucket.secondary].filter(Boolean);
  if(!windows.length)throw Error('Codex reported no usage windows');
  return left(windows.map(w=>w.resetsAt&&w.resetsAt*1000<=now?0:w.usedPercent));
}
export function claudeLeft(data,now=Date.now()) {
  if(!data.five_hour&&!data.seven_day)throw Error('Claude reported no usage windows');
  return left([data.five_hour,data.seven_day,data.seven_day_sonnet].filter(Boolean)
    .map(w=>w.resets_at&&Date.parse(w.resets_at)<=now?0:w.utilization));
}

async function readCodex() {
  const session=new CodexSession(process.cwd(),()=>{});
  try {await session.ready;return codexLeft(await session.rpc('account/rateLimits/read'));}
  finally {session.close();}
}
// An expired token is renewed by Claude Code itself on its next (tiny) request.
const refresh=()=>new Promise(done=>{
  const child=execFile(claudeBin(),['--print','--model','haiku','--tools','','--strict-mcp-config','--no-session-persistence','reply ok'],
    {timeout:90000,env:{...process.env,CLAUDE_CONFIG_DIR:claudeDir()}},()=>done());
  child.stdin.end();
});
async function readClaude() {
  let auth=login();
  if(auth.expiresAt<=Date.now()+60000){await refresh();auth=login();}
  const response=await fetch('https://api.anthropic.com/api/oauth/usage',{
    headers:{Authorization:'Bearer '+auth.accessToken,'anthropic-beta':'oauth-2025-04-20'},
    redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error(`Claude usage endpoint answered HTTP ${response.status}`);
  return claudeLeft(await response.json());
}

const cache=new Map();
export function markExhausted(provider) {cache.set(provider,{at:Date.now(),value:0});}
async function reading(name,read) {
  const cached=cache.get(name);
  if(cached&&Date.now()-cached.at<CACHE_MS)return cached.value;
  try {
    const value=await read();cache.set(name,{at:Date.now(),value});return value;
  }catch(error) {
    console.error(`${name} allowance unavailable: ${error.message}`);
    return cached?.value??null;
  }
}
// Why no subscription can answer right now, in words for the person waiting; null if one should be able to.
export async function outageReason({readers={codex:readCodex,claude:readClaude}}={}) {
  cache.delete('codex');
  const signedIn=existsSync(credentials());
  if(await reading('codex',readers.codex)!==0)return null;
  if(!signedIn)return 'Codex has no allowance left and Claude is not signed in on the server.';
  return await reading('claude',readers.claude)===0?'Codex and Claude both have no allowance left.':null;
}
export function pick({codex,claude},{audio=false}={}) {
  // Only Codex can listen to voice notes, so it keeps them while it has anything left.
  if(audio&&codex>0)return 'codex';
  return claude!==null&&claude>(codex??0)?'claude':'codex';
}
export async function chooseProvider({audio=false,readers={codex:readCodex,claude:readClaude}}={}) {
  // Without a Claude login for this user there is nothing to choose.
  if(!existsSync(credentials()))return 'codex';
  const [codex,claude]=await Promise.all([reading('codex',readers.codex),reading('claude',readers.claude)]);
  const provider=pick({codex,claude},{audio});
  console.log(`Allowance left: codex ${codex??'unknown'}%, claude ${claude??'unknown'}% -> ${provider}`);
  return provider;
}

if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) {
  if(!existsSync(credentials()))console.log(`No Claude login in ${claudeDir()}; the bot uses codex.`);
  const [codex,claude]=await Promise.all([reading('codex',readCodex),existsSync(credentials())?reading('claude',readClaude):null]);
  console.log(JSON.stringify({codexLeftPercent:codex,claudeLeftPercent:claude,choice:pick({codex,claude})}));
}
