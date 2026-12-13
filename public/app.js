/* global SimpleWebAuthnBrowser */
const $=id=>document.getElementById(id);
let current=null,cursor=0,attachments=[],polling=false,answer=null,busy=false,selectVersion=0,authenticated=false,sending=false;
function authentication(value){authenticated=value;$('gate').hidden=value;$('workspace').hidden=!value;document.body.classList.toggle('chat-mode',value);if(!value){selectVersion++;current=null;busy=false;$('session-menu').close();}controls();}
async function api(path,body,method=body?'POST':'GET') {
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),20000);
 try{const r=await fetch('/api'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:controller.signal});const data=await r.json();if(!r.ok){if(r.status===401)authentication(false);throw Error(data.error||'Request failed');}return data;}
 catch(e){if(e.name==='AbortError')throw Error('Connection timed out. Your draft is saved here; please try again.');throw e;}finally{clearTimeout(timeout);}
}
function notice(e){$('notice').textContent=e?.message||e||'';}
async function status(){
 const s=await api('/auth/status');authentication(s.authenticated);if(!s.authenticated)return;
 // Enable the composer before fetching history: a failed list must not block typing.
 if(!current)$('title').textContent='New session';
 const version=selectVersion;try{const rows=await list();if(!current&&version===selectVersion&&!sending&&!$('prompt').value.trim()){const active=rows.find(row=>!row.closed);if(active)await select(active);}}catch(e){notice(e);}
}
$('open-menu').onclick=()=>$('session-menu').showModal();
$('dismiss-menu').onclick=()=>$('session-menu').close();
$('session-menu').onclick=e=>{if(e.target===$('session-menu')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}};
async function register(){const code=$('enrollment').value.trim();const optionsJSON=await api('/auth/register/options',{code});const credential=await SimpleWebAuthnBrowser.startRegistration({optionsJSON});await api('/auth/register/verify',{credential});$('enrollment').value='';await status();}
$('unlock').onclick=async()=>{try{notice('');const optionsJSON=await api('/auth/login/options',{});const c=await SimpleWebAuthnBrowser.startAuthentication({optionsJSON});await api('/auth/login/verify',c);await status();}catch(e){notice(e);}};
$('enroll').onclick=()=>register().then(()=>notice('Device linked.')).catch(notice);
$('logout').onclick=()=>api('/auth/logout',{}).then(status).catch(notice);
async function list(){const rows=await api('/sessions');$('sessions').replaceChildren();for(const s of rows){const b=document.createElement('button');b.className=s.id===current?.id?'selected':'';b.textContent=s.title+(s.closed?' · closed':'');b.onclick=()=>select(s);$('sessions').append(b);}return rows;}
function controls(){const disabled=!current||!!current.closed;$('prompt').disabled=!authenticated;$('prompt').placeholder=current?.closed?'Write a message to start a new session…':'What would you like to work on?';$('files').disabled=disabled;$('send').disabled=!authenticated||sending||(busy&&!current?.closed);$('close').disabled=disabled;}
async function select(s){$('session-menu').close();selectVersion++;current=s;cursor=0;attachments=[];answer=null;busy=false;$('messages').replaceChildren();$('attachments').textContent='';$('title').textContent=s.title;controls();await poll();list().catch(notice);}
function bubble(text,kind){const el=document.createElement('pre');el.className='message '+kind;el.textContent=text;$('messages').append(el);return el;}
$('new').onclick=()=>{selectVersion++;current=null;cursor=0;attachments=[];answer=null;busy=false;$('session-menu').close();$('messages').replaceChildren();$('attachments').textContent='';$('prompt').value='';$('title').textContent='New session';notice('');controls();list().catch(notice);$('prompt').focus();};
$('close').onclick=async()=>{try{await api('/sessions/'+current.id,undefined,'DELETE');current.closed=1;controls();await list();notice('Session closed. History remains available.');}catch(e){notice(e);}};
$('files').onchange=async()=>{const s=current;try{for(const file of $('files').files){if(file.size>10*1024*1024)throw Error('Files must be 10 MB or smaller');const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});const f=await api('/sessions/'+s.id+'/files',{name:file.name,base64});if(current?.id===s.id)attachments.push(f);} $('attachments').textContent=attachments.map(f=>f.name).join(' · ');}catch(e){notice(e);}finally{$('files').value='';}};
$('composer').onsubmit=async e=>{e.preventDefault();if(sending||(busy&&!current?.closed)||!authenticated)return;const submitted=$('prompt').value;const sentFiles=attachments.map(f=>f.id);sending=true;controls();try{if(!current||current.closed){const created=await api('/sessions',{title:'Session · '+new Date().toLocaleString()});await select(created);}const s=current;await api('/sessions/'+s.id+'/prompts',{text:submitted,files:sentFiles});if(current?.id===s.id){if($('prompt').value===submitted)$('prompt').value='';attachments=attachments.filter(f=>!sentFiles.includes(f.id));$('attachments').textContent=attachments.map(f=>f.name).join(' · ');busy=true;notice('Codex is working…');}}catch(e){busy=false;notice(e);}finally{sending=false;controls();}};
async function poll(){if(!current||polling)return;polling=true;const id=current.id,version=selectVersion;try{let more=true;while(more){const events=await api('/sessions/'+id+'/events?after='+cursor);more=events.length===200;if(version!==selectVersion)return;for(const e of events){cursor=e.id;if(e.method==='portal/prompt'){bubble(e.params.text+(e.params.files.length?'\n📎 '+e.params.files.join(', '):''),'user');answer=null;busy=true;}if(e.method==='item/agentMessage/delta'){answer??=bubble('','assistant');answer.textContent+=e.params.delta;}if(e.method==='item/completed'&&e.params.item?.type==='agentMessage'){if(!answer)bubble(e.params.item.text,'assistant');answer=null;}if(e.method==='turn/completed'){busy=false;notice(e.params.turn?.status==='failed'?'Codex failed: '+(e.params.turn.error?.message||'Check server logs'):'');}if(e.method==='portal/disconnected'){busy=false;notice(e.params.message);}}controls();if(events.length)$('messages').scrollTop=$('messages').scrollHeight;}}catch(e){notice(e);}finally{polling=false;}}
setInterval(poll,1500);status().catch(notice);

window.addEventListener('pageshow',e=>{if(e.persisted)status().catch(notice);});
if(window.visualViewport){const fit=()=>{document.documentElement.style.setProperty('--chat-height',window.visualViewport.height+'px');};window.visualViewport.addEventListener('resize',fit);fit();}
