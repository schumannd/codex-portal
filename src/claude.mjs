// A Claude Code session with the same interface and events as CodexSession.
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {claudeBin,claudeDir,markExhausted} from './allowance.mjs';

export const CLAUDE_MODEL='claude-sonnet-5-6';
export const CLAUDE_EFFORT='medium';
const PREFIX='claude:';
export const isClaudeThread=id=>Boolean(id?.startsWith(PREFIX));
const IMAGE_TYPES={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif'};
const ITEM_TYPES={Bash:'commandExecution',Edit:'fileChange',Write:'fileChange',WebSearch:'webSearch',WebFetch:'webSearch'};

function content(text,inputs) {
  const blocks=[];const notes=[];
  for(const input of inputs) {
    const type=IMAGE_TYPES[input.path?.split('.').pop().toLowerCase()];
    if(input.type==='localImage'&&type)blocks.push({type:'image',source:{type:'base64',media_type:type,data:readFileSync(input.path).toString('base64')}});
    else if(input.type==='localAudio')notes.push('You cannot listen to audio in this session. Say so instead of guessing what a voice note says.');
  }
  return [...blocks,{type:'text',text:[text,...new Set(notes)].join('\n\n')}];
}

// The bot's own tools (Telegram, notes, GitHub), offered to Claude as a loopback MCP server.
async function toolServer(tools,call) {
  const token=randomBytes(24).toString('hex');
  const server=createServer(async(req,res)=>{
    if(req.headers.authorization!=='Bearer '+token){res.statusCode=401;res.end();return;}
    if(req.method!=='POST'){res.statusCode=405;res.end();return;}
    try {
      const parts=[];for await(const part of req)parts.push(part);
      const message=JSON.parse(Buffer.concat(parts).toString('utf8'));
      if(message.id===undefined){res.statusCode=202;res.end();return;}
      let result;
      if(message.method==='initialize')result={protocolVersion:message.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'pydavid',version:'1'}};
      else if(message.method==='tools/list')result={tools:tools.map(({name,description,inputSchema})=>({name,description,inputSchema}))};
      else if(message.method==='tools/call') {
        const reply=await call({tool:message.params.name,arguments:message.params.arguments,callId:randomUUID()});
        result={content:reply.contentItems.map(item=>({type:'text',text:item.text})),isError:!reply.success};
      } else result={};
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({jsonrpc:'2.0',id:message.id,result}));
    }catch{res.statusCode=500;res.end();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  server.unref();
  return {server,config:{mcpServers:{pydavid:{type:'http',url:`http://127.0.0.1:${server.address().port}/`,headers:{Authorization:'Bearer '+token}}}}};
}

export class ClaudeSession {
  constructor(cwd,onEvent,command,options={}) {
    this.cwd=cwd;this.onEvent=onEvent;this.command=command||claudeBin();this.options=options;
    this.restricted=Boolean(options.permissionProfile||options.sandboxCommand);
  }
  async start(cwd,threadId) {
    this.threadId=threadId||PREFIX+randomUUID();
    const {dynamicTools:tools,onToolCall}=this.options;
    if(tools?.length&&onToolCall) {
      const mcp=await toolServer(tools,request=>{
        this.onEvent({method:'portal/toolStarted',params:{tool:request.tool}});
        return onToolCall(request);
      });
      this.tools=mcp.server;
      this.toolConfig=join(cwd,`.pydavid-mcp-${randomUUID()}.json`);
      writeFileSync(this.toolConfig,JSON.stringify(mcp.config),{mode:0o600,flag:'wx'});
    }
    return this.threadId;
  }
  args() {
    const id=this.threadId.slice(PREFIX.length);
    const projects=join(claudeDir(),'projects');
    const saved=existsSync(projects)&&readdirSync(projects).some(dir=>existsSync(join(projects,dir,id+'.jsonl')));
    const tools=this.tools?['mcp__pydavid']:[];
    const args=['--print','--input-format','stream-json','--output-format','stream-json','--include-partial-messages','--verbose',
      '--model',CLAUDE_MODEL,'--effort',CLAUDE_EFFORT,saved?'--resume':'--session-id',id,
      '--strict-mcp-config',...(this.toolConfig?['--mcp-config',this.toolConfig]:[]),
      ...(this.options.developerInstructions?['--append-system-prompt',this.options.developerInstructions]:[])];
    // Members get file tools confined to their workspace and no shell; David gets the full tool set.
    if(this.restricted)args.push('--restricted','--tools','Read,Glob,Grep,Write,Edit,WebSearch',
      '--permission-mode','acceptEdits','--permission-prompts','none','--allowedTools',['WebSearch',...tools].join(','),
      '--disallowedTools','Read(./.codex-home/**),Edit(./.codex-home/**)');
    else args.push('--dangerously-skip-permissions');
    return args;
  }
  // David's unrestricted session may write only where the Codex sandbox lets him: the workspace and repositories.
  spawnCommand(args) {
    if(this.restricted||!existsSync('/usr/bin/bwrap'))return [this.command,args];
    const writable=[...new Set([this.cwd,claudeDir(),...(this.options.writableRoots||[])])];
    return ['/usr/bin/bwrap',['--die-with-parent','--ro-bind','/','/','--dev','/dev','--proc','/proc','--tmpfs','/tmp',
      ...writable.flatMap(path=>['--bind-try',path,path]),'--chdir',this.cwd,'--',this.command,...args]];
  }
  async prompt(text,inputs=[]) {
    mkdirSync(claudeDir(),{recursive:true,mode:0o700});
    const env=Object.fromEntries(Object.entries(process.env)
      .filter(([key])=>!key.startsWith('TELEGRAM_')&&!['GH_TOKEN','GITHUB_TOKEN','ANTHROPIC_API_KEY'].includes(key)));
    Object.assign(env,{CLAUDE_CONFIG_DIR:claudeDir(),DISABLE_AUTOUPDATER:'1'});
    const message=JSON.stringify({type:'user',message:{role:'user',content:content(text,inputs)}})+'\n';
    const [command,args]=this.spawnCommand(this.args());
    const proc=this.proc=spawn(command,args,{cwd:this.cwd,env,stdio:['pipe','pipe','pipe']});
    let done=false,stderr='';
    const running=new Map();
    const emit=(method,params)=>this.onEvent({method,params});
    const finish=turn=>{if(!done&&!this.closed){done=true;emit('turn/completed',{turn});}};
    const failed=reason=>{
      if(/rate limit|usage limit|hit your limit|out of credits|\b429\b/i.test(reason))markExhausted('claude');
      console.error(`Claude turn failed: ${reason.slice(0,500)}`);
      finish({status:'failed',error:{message:'Claude turn failed'}});
    };
    createInterface({input:proc.stdout}).on('line',line=>{
      let msg;try{msg=JSON.parse(line);}catch{return;}
      if(msg.parent_tool_use_id)return;
      if(msg.type==='stream_event'&&msg.event?.delta?.type==='text_delta')emit('item/agentMessage/delta',{delta:msg.event.delta.text});
      if(msg.type==='assistant')for(const block of msg.message.content) {
        if(block.type==='text')emit('item/completed',{item:{id:randomUUID(),type:'agentMessage',text:block.text}});
        if(block.type==='tool_use') {
          const item={id:block.id,type:ITEM_TYPES[block.name]||'dynamicToolCall'};
          running.set(block.id,item);emit('item/started',{item});
        }
      }
      if(msg.type==='user'&&Array.isArray(msg.message.content))for(const block of msg.message.content) {
        const item=running.get(block.tool_use_id);
        if(item){running.delete(block.tool_use_id);emit('item/completed',{item});}
      }
      if(msg.type==='result') {
        if(msg.subtype==='success'&&!msg.is_error)finish({status:'completed',items:[{type:'agentMessage',phase:'final_answer',text:msg.result}]});
        else failed(String(msg.result||msg.subtype));
      }
    });
    proc.stderr.on('data',data=>{stderr=(stderr+data).slice(-2000);});
    proc.stdin.on('error',()=>{});
    proc.on('error',error=>failed(error.message));
    proc.on('close',code=>{if(!done)failed(stderr||`exit ${code}`);});
    emit('turn/started',{});
    proc.stdin.end(message);
    return {turn:{id:this.threadId}};
  }
  close() {
    this.closed=true;
    this.tools?.close();
    if(this.toolConfig)rmSync(this.toolConfig,{force:true});
    const proc=this.proc;if(!proc||proc.exitCode!==null)return;
    proc.kill('SIGTERM');const t=setTimeout(()=>proc.kill('SIGKILL'),3000);t.unref();
  }
}
