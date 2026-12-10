const {chromium}=require('playwright-core');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const dir=path.join(__dirname,'..');
fs.mkdirSync(path.join(dir,'.test'),{recursive:true});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{for(const width of [390,1100]){
  const chat={id:'group',metadata:{group:true,character_ids:['alice','bob'],muted_character_ids:['bob'],lumiverse_presence:{enabled:true,seeLast:false,includeMuted:false,minIndex:0,startedAt:100,modes:{},attendance:{}}}};
  const rows=Array.from({length:70},(_,index)=>({id:'m'+index,index_in_chat:index,is_user:index%2===0,name:index%2?'Alice':'You',content:'Full message '+(index+1)+' about something the characters witnessed.',created_at:50,extra:{},metadata:{lumiverse_presence:{v:1,present:['alice'],locked:false},other_extension:{retained:true}}}));
  let receive,intercept;const handlers=new Map(),waiting=new Map(),writes=[];
  const api={host:{capabilities:{'chat-lean-messages-v1':1,'chat-conditional-metadata-v1':1}},chats:{get:async id=>id==='solo'?{id,metadata:{}}:id==='group'?structuredClone(chat):null,compareAndSetMetadata:async(id,input)=>{if(JSON.stringify(chat.metadata)!==JSON.stringify(input.expected_metadata))return null;chat.metadata=structuredClone(input.metadata);return structuredClone(chat)}},characters:{get:async id=>({id,name:id==='alice'?'Alice':'Bob',avatar_url:null})},chat:{getMessages:async()=>structuredClone(rows),updateMessage:async(id,mid,patch)=>{writes.push(patch);const m=rows.find(m=>m.id===mid);m.metadata={...m.metadata,lumiverse_presence:structuredClone(patch.ownMetadata)}}},registerInterceptor(fn,options){intercept=fn;assert.equal(options.required,true)},on(name,fn){handlers.set(name,fn)},onFrontendMessage(fn){receive=fn},sendToFrontend(result,user,options){assert.equal(user,'owner');if(result.requestId){assert.equal(options.frontendSessionId,'document-1');const res=waiting.get(result.requestId);waiting.delete(result.requestId);res.setHeader('content-type','application/json');res.end(JSON.stringify(result))}}};
  vm.runInNewContext(fs.readFileSync(path.join(dir,'dist/backend.js'),'utf8'),{spindle:api,Date,Map,Set,JSON,Error,Promise,Number,Array,Object,String,console});
  const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--lumiverse-bg:#fffafd;--lumiverse-bg-elevated:#fff;--lumiverse-border:#ead5df;--lumiverse-text:#533345;--lumiverse-text-muted:#8b6d7d;--lumiverse-fill-subtle:#f9edf3;--lumiverse-primary:#b75b85}*{box-sizing:border-box}body{margin:0;font:13px system-ui}#panel{width:min(100%,480px)}#stream{padding:12px}.bubble{padding:12px;border:1px solid #ddd;margin:8px 0}dialog{width:min(420px,calc(100vw - 16px));border:1px solid #ccc;border-radius:8px}dialog::backdrop{background:#0005}</style><link rel="stylesheet" href="/theme.css"><div id="panel"></div><div id="stream"><div class="bubble" data-message="m69">Message 70 in the conversation.</div></div><script type="module">
   import {setup} from '/frontend.js';window.active='group';window.events=new Map();let listener;
   const injects=new Set();
   window.ctx={getActiveChat:()=>({chatId:window.active}),dom:{addStyle(css){const s=document.createElement('style');s.textContent=css;document.head.append(s);return()=>s.remove()},inject(target,html){const wrap=document.createElement('div');wrap.innerHTML=html;target.append(wrap);injects.add(wrap);return wrap},uninject(w){w.remove();injects.delete(w)},listMessageElements:()=>[...document.querySelectorAll('[data-message]')].map(element=>({element,messageId:element.dataset.message}))},events:{on(name,fn){if(!window.events.has(name))window.events.set(name,new Set());window.events.get(name).add(fn);return()=>window.events.get(name).delete(fn)}},ui:{registerDrawerTab(){const root=document.createElement('div');document.querySelector('#panel').append(root);return{root,destroy(){root.remove()},onActivate(){return()=>{}}}},showConfirm:async()=>({confirmed:true}),showModal({title}){const d=document.createElement('dialog'),root=document.createElement('div'),b=document.createElement('button');b.textContent='Close';b.onclick=()=>{d.close();d.remove();for(const fn of callbacks)fn()};d.setAttribute('aria-label',title);d.append(b,root);document.body.append(d);d.showModal();const callbacks=[];return{root,onDismiss(fn){callbacks.push(fn)},dismiss(){b.click()}}}},onBackendMessage(fn){listener=fn;return()=>{listener=null}},sendToBackend(payload){fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}).then(r=>r.json()).then(r=>listener?.(r))}};
   window.emit=(name,data)=>{for(const fn of window.events.get(name)||[])fn(data)};window.remount=()=>{window.disposePresence?.();window.disposePresence=setup(window.ctx)};window.remount();
  </script>`;
  const server=http.createServer(async(req,res)=>{
   if(req.url==='/')return res.end(html);
   if(req.url==='/frontend.js'){res.setHeader('content-type','text/javascript');return res.end(fs.readFileSync(path.join(dir,'dist/frontend.js')))}
   if(req.url==='/theme.css'){res.setHeader('content-type','text/css');return res.end(process.env.THEME_CSS?fs.readFileSync(process.env.THEME_CSS):'')}
   if(req.url==='/rpc'){let text='';for await(const chunk of req)text+=chunk;const data=JSON.parse(text);waiting.set(data.requestId,res);receive(data,'owner','document-1');return}
   res.statusCode=404;res.end();
  });await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const page=await browser.newPage({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('https://**',route=>route.abort());
  try{
   await page.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:'Group members',exact:true}).waitFor();
   assert.equal(await page.locator('.pr-message').count(),40);
   const bubble=page.locator('.bubble');assert.equal(await bubble.locator('button[aria-pressed=true]').count(),1);assert.equal(await bubble.locator('button[aria-pressed=false]:visible').count(),0);
   await bubble.getByRole('button',{name:'Edit who remembers message 70',exact:true}).click();
   const dialog=page.getByRole('dialog',{name:'Message presence',exact:true});await dialog.getByRole('button',{name:'Remember message 70 for Bob',exact:true}).click();
   await dialog.getByRole('button',{name:'Forget message 70 for Bob',exact:true}).waitFor();assert.deepEqual(rows[69].metadata.lumiverse_presence.present,['alice','bob']);assert.equal(rows[69].metadata.other_extension.retained,true);
   await dialog.getByRole('button',{name:'Close',exact:true}).click();
   await page.getByRole('combobox',{name:'Attendance for Bob',exact:true}).selectOption('present');await page.waitForFunction(()=>!document.querySelector('[aria-label="Attendance for Bob"]').disabled);assert.equal(chat.metadata.lumiverse_presence.attendance.bob,'present');
   await page.getByRole('combobox',{name:'Memory mode for Bob',exact:true}).selectOption('omniscient');await page.waitForFunction(()=>!document.querySelector('[aria-label="Memory mode for Bob"]').disabled);
   await page.evaluate(()=>window.remount());await page.getByRole('heading',{name:'Group members',exact:true}).waitFor();assert.equal(await page.getByRole('combobox',{name:'Attendance for Bob',exact:true}).inputValue(),'present');assert.equal(await page.getByRole('combobox',{name:'Memory mode for Bob',exact:true}).inputValue(),'omniscient');
   await page.getByText('Memory tools',{exact:true}).click();await page.getByRole('combobox',{name:'Whose memory',exact:true}).selectOption('bob');await page.getByRole('combobox',{name:'Memory operation',exact:true}).selectOption('forget');await page.getByRole('spinbutton',{name:'First message',exact:true}).fill('70');await page.getByRole('button',{name:'Apply to range',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[aria-label="Attendance for Bob"]').disabled);assert.deepEqual(rows[69].metadata.lumiverse_presence.present,['alice']);
   await page.getByRole('button',{name:'Earlier',exact:true}).click();await page.getByRole('button',{name:'#1 · You',exact:true}).waitFor();assert.equal(await page.locator('.pr-message').count(),30);
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);assert.equal(overflow,false,'no horizontal overflow on mobile or desktop');
   const prompt=rows.map(m=>({role:m.is_user?'user':'assistant',content:m.content,__isChatHistory:true,sourceMessageId:m.id}));const context={userId:'owner',chatId:'group',characterId:'bob',generationId:'g',generationType:'normal',isDryRun:true,signal:new AbortController().signal};
   assert.equal((await intercept(prompt,context)).length,70,'actual compiled backend uses narrator mode saved by UI');
   handlers.get('GENERATION_STARTED')({generationId:'legacy-ui',chatId:'group',characterId:'bob',generationType:'normal',frontendSessionId:'document-1'},'owner');
   assert.equal((await intercept(prompt,{...context,isDryRun:undefined,dryRun:false,characterId:undefined,generationId:undefined,frontendSessionId:'document-1'})).length,70,'compiled backend binds selected speaker on legacy hosts');
   await page.screenshot({path:path.join(dir,'.test','presence-'+width+'.png'),fullPage:false});
   await page.evaluate(()=>{window.active='solo';window.emit('CHAT_SWITCHED',{})});await page.getByText('Presence is inactive in individual chats.',{exact:false}).waitFor();assert.equal(await bubble.locator('.pr-chips').count(),0,'solo switch removes decorations');
   await page.evaluate(()=>window.disposePresence());assert.equal(await page.locator('.pr-root').count(),0);assert.deepEqual(errors,[]);
   console.log(JSON.stringify({width,touch:width===390,theme:!!process.env.THEME_CSS,perMessageToggle:true,savedAcrossRemount:true,bulkMemoryTools:true,pagination:true,compiledPromptFilter:true,soloInactive:true,noHorizontalOverflow:true,cleanup:true}));
  }finally{await page.close();await new Promise(r=>server.close(r))}
 }}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

