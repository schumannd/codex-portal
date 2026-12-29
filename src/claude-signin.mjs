// Tells David when the server's Claude sign-in is missing, rejected or about to end.
// Signing in lasts until a fixed date; using it does not extend it.
import {readFileSync,writeFileSync,rmSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {claudeBin,claudeDir} from './allowance.mjs';

const DAY=86400000,WARN_MS=3*DAY;
const SIGNED_OUT=/please run \/login|not logged in|failed to authenticate|authentication_error|invalid_grant|login (has )?expired|reached its time limit|oauth token (has )?(been )?(expired|revoked)/i;
export const SIGN_IN_COMMAND="ssh -t devServer 'sudo -iu codexportal env CLAUDE_CONFIG_DIR=/var/lib/codex-portal/.claude /opt/auto-development/claude auth login'";

const run=args=>new Promise(done=>{
  const child=execFile(claudeBin(),args,{timeout:90000,env:{...process.env,CLAUDE_CONFIG_DIR:claudeDir()}},
    (error,stdout,stderr)=>done({ok:!error,output:stdout+stderr}));
  child.stdin.end();
});
const readLogin=()=>JSON.parse(readFileSync(join(claudeDir(),'.credentials.json'),'utf8')).claudeAiOauth;
const usageStatus=async token=>(await fetch('https://api.anthropic.com/api/oauth/usage',{
  headers:{Authorization:'Bearer '+token,'anthropic-beta':'oauth-2025-04-20'},
  redirect:'error',signal:AbortSignal.timeout(10000)})).status;

// The earliest end date from `claude auth status --text`; null if it names none.
export function signInEnd(text,now=Date.now()) {
  const line=text.split('\n').find(l=>/sign-in (ends|may have ended|can end)/i.test(l));
  if(!line)return null;
  if(/any day now|may have ended|can end at any time/i.test(line))return now;
  const dates=(line.match(/\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?/g)||[]).map(d=>Date.parse(d)).filter(Number.isFinite);
  return dates.length?Math.min(...dates):null;
}
// 'signin' needs a new sign-in now, 'soon' within three days; 'unknown' is a passing fault.
export async function claudeSignIn({read=readLogin,command=run,usage=usageStatus,now=Date.now()}={}) {
  let auth;
  try {auth=read();}catch(error) {return {state:error.code==='ENOENT'||error instanceof SyntaxError?'signin':'unknown'};}
  if(!auth?.accessToken)return {state:'signin'};
  if(auth.expiresAt<=now+60000) {
    // Claude Code renews an expired token on its next (tiny) request.
    const renewal=await command(['--print','--model','haiku','--tools','','--strict-mcp-config','--no-session-persistence','reply ok']);
    if(SIGNED_OUT.test(renewal.output)&&!renewal.ok)return {state:'signin'};
    try {auth=read();}catch{return {state:'unknown'};}
    if(!auth?.accessToken)return {state:'signin'};
    if(auth.expiresAt<=now)return {state:'unknown'};
  }
  const status=await usage(auth.accessToken).catch(()=>0);
  if(status===401)return {state:'signin'};
  const end=signInEnd((await command(['auth','status','--text'])).output,now);
  if(end!==null&&end-now<=WARN_MS)return {state:'soon',end};
  return {state:status===200?'ok':'unknown'};
}
export function signInMessage({state,end}) {
  const reason=state==='soon'
    ?`The server's Claude sign-in ends ${new Date(end).toISOString().slice(0,10)} or shortly after.`
    :'The server needs a Claude sign-in. Until then I can only use Codex.';
  return `${reason}\nRun this in a normal Terminal window on your Mac:\n\n${SIGN_IN_COMMAND}`;
}
// Checks and notifies once per problem, then once a day while it lasts, also across restarts.
export function signInNotifier({stateFile,notify,check=claudeSignIn,now=Date.now}) {
  return async()=>{
    const result=await check();
    if(result.state==='unknown')return;
    if(result.state==='ok'){rmSync(stateFile,{force:true});return;}
    let last;try{last=JSON.parse(readFileSync(stateFile,'utf8'));}catch{}
    if(last?.state===result.state&&now()-last.at<DAY)return;
    await notify(signInMessage(result));
    writeFileSync(stateFile,JSON.stringify({state:result.state,at:now()}),{mode:0o600});
  };
}
