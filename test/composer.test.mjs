import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const script=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function app(handler){
 const elements=new Map();const element=id=>{if(!elements.has(id))elements.set(id,{disabled:true,value:'',textContent:'',children:[],style:{setProperty(){}},classList:{toggle(){}},close(){this.open=false;},focus(){},replaceChildren(){this.children=[];},append(child){this.children.push(child);}});return elements.get(id);};
 const requests=[];const context=vm.createContext({document:{getElementById:element,body:{classList:{toggle(){}}},createElement:()=>({})},window:{addEventListener(){}},setInterval(){},setTimeout,clearTimeout,AbortController,fetch:async(path,options)=>{requests.push({path,options});const result=await handler(path,options);return {ok:!result.status||result.status<400,status:result.status||200,json:async()=>result.json};}});
 vm.runInContext(script,context);await flush();return {element,requests,context};
}
const active={id:'active',title:'Active',closed:0};
const response=(path)=>({json:path==='/api/auth/status'?{authenticated:true}:path==='/api/sessions'?[active]:[]});
test('session list failure leaves authenticated composer usable',async()=>{
 const a=await app(path=>path==='/api/sessions'?{status:503,json:{error:'List unavailable'}}:response(path));
 assert.equal(a.element('prompt').disabled,false);assert.equal(a.element('send').disabled,false);assert.equal(a.element('notice').textContent,'List unavailable');
});
test('slow session list does not delay enabling typing',async()=>{
 let finish;const delayed=new Promise(resolve=>finish=resolve);
 const a=await app(path=>path==='/api/sessions'?delayed:response(path));assert.equal(a.element('prompt').disabled,false);finish({json:[]});await flush();
});
test('New session closes navigation and enables a draft without starting backend',async()=>{
 const a=await app(response);a.element('session-menu').open=true;a.element('new').onclick();
 assert.equal(a.element('session-menu').open,false);assert.equal(a.element('prompt').disabled,false);assert.equal(a.element('title').textContent,'New session');assert.ok(a.requests.every(r=>r.options.method==='GET'));
});
test('closed session accepts typing and creates a fresh session on send',async()=>{
 const a=await app((path,opts)=>path==='/api/sessions'&&opts.method==='POST'?{json:{...active,id:'created'}}:response(path));
 await vm.runInContext("select({id:'closed',title:'Closed',closed:1})",a.context);
 assert.equal(a.element('prompt').disabled,false);a.element('prompt').value='New conversation';await a.element('composer').onsubmit({preventDefault(){}});
 assert.ok(a.requests.some(r=>r.path==='/api/sessions/created/prompts'&&JSON.parse(r.options.body).text==='New conversation'));
});
test('typing while send is pending preserves the next draft',async()=>{
 let finish;const delayed=new Promise(resolve=>finish=resolve);
 const a=await app(path=>path.endsWith('/prompts')?delayed:response(path));a.element('prompt').value='First';const pending=a.element('composer').onsubmit({preventDefault(){}});await flush();
 a.element('prompt').value='Next draft';finish({json:{ok:true}});await pending;assert.equal(a.element('prompt').value,'Next draft');
});
test('expired authentication disables sending and returns to login',async()=>{
 const a=await app(path=>path.endsWith('/prompts')?{status:401,json:{error:'Sign in again'}}:response(path));a.element('prompt').value='Keep this draft';await a.element('composer').onsubmit({preventDefault(){}});
 assert.equal(a.element('workspace').hidden,true);assert.equal(a.element('send').disabled,true);assert.equal(a.element('prompt').value,'Keep this draft');
});
test('late history loading cannot replace a new draft',async()=>{
 let finish;const delayed=new Promise(resolve=>finish=resolve);
 const a=await app(path=>path==='/api/sessions'?delayed:response(path));a.element('prompt').value='Already typing';finish({json:[active]});await flush();
 assert.equal(a.element('title').textContent,'New session');assert.equal(a.element('prompt').value,'Already typing');
});
test('starting a new chat while a send finishes cannot leave Send stuck',async()=>{
 let finish;const delayed=new Promise(resolve=>finish=resolve);
 const a=await app(path=>path.endsWith('/prompts')?delayed:response(path));a.element('prompt').value='Old session message';const pending=a.element('composer').onsubmit({preventDefault(){}});await flush();a.element('new').onclick();a.element('prompt').value='New session draft';finish({json:{ok:true}});await pending;
 assert.equal(a.element('send').disabled,false);assert.equal(a.element('prompt').value,'New session draft');
});
