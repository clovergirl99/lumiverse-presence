import {test,expect} from 'bun:test';
import {KEY,settings,presentNow,memory,filterPrompt,type Message,type Memory} from '../src/model';
import {PresenceService} from '../src/service';
test('legacy host uses the selected speaker from the matching generation-start event',async()=>{
 const h=harness();h.chat.metadata[KEY].seeLast=false;
 h.service.start({generationId:'legacy',chatId:'group',characterId:'bob',generationType:'normal',frontendSessionId:'tab-a'},'owner');
 const ctx=h.ctx({characterId:undefined,generationId:undefined,frontendSessionId:'tab-a',isDryRun:undefined,dryRun:false});
 expect((await h.service.intercept(h.prompt(),ctx)).map(x=>x.content)).toEqual(['Keep instructions','transformed b','prefix']);
});
test('legacy regeneration uses the event target and stores completion memory under its real generation ID',async()=>{
 const h=harness();
 h.service.start({generationId:'legacy-swipe',chatId:'group',characterId:'bob',generationType:'swipe',targetMessageId:'b'},'owner');
 const ctx=h.ctx({characterId:undefined,generationId:undefined,generationType:'swipe',excludeMessageId:undefined});
 expect((await h.service.intercept(h.prompt(),ctx)).map(x=>x.content)).toEqual(['Keep instructions','transformed a','prefix']);
 await h.service.finish({generationId:'legacy-swipe',chatId:'group',messageId:'b'},'owner');
 expect(h.rows[0].metadata[KEY].present).toContain('bob');
});
test('legacy binding never guesses between concurrent generations, chats, or accounts',async()=>{
 const h=harness(),ctx=h.ctx({characterId:undefined,generationId:undefined});
 h.service.start({generationId:'foreign',chatId:'group',characterId:'bob'},'other');
 await expect(h.service.intercept(h.prompt(),ctx)).rejects.toThrow('bind this generation');
 h.service.start({generationId:'wrong-chat',chatId:'elsewhere',characterId:'bob'},'owner');
 await expect(h.service.intercept(h.prompt(),ctx)).rejects.toThrow('bind this generation');
 h.service.start({generationId:'one',chatId:'group',characterId:'alice'},'owner');
 h.service.start({generationId:'two',chatId:'group',characterId:'bob'},'owner');
 await expect(h.service.intercept(h.prompt(),ctx)).rejects.toThrow('bind this generation');
 h.service.stop('one');expect((await h.service.intercept(h.prompt(),ctx)).map(x=>x.content)).toContain('transformed b');
});
test('generation and session IDs disambiguate simultaneous selected speakers',async()=>{
 const h=harness();h.chat.metadata[KEY].seeLast=false;
 h.service.start({generationId:'one',chatId:'group',characterId:'alice',frontendSessionId:'tab-a'},'owner');
 h.service.start({generationId:'two',chatId:'group',characterId:'bob',frontendSessionId:'tab-b'},'owner');
 expect((await h.service.intercept(h.prompt(),h.ctx({characterId:undefined,generationId:'two',frontendSessionId:'tab-b'}))).map(x=>x.content)).toEqual(['Keep instructions','transformed b','prefix']);
 await expect(h.service.intercept(h.prompt(),h.ctx({characterId:undefined,generationId:'two',frontendSessionId:'tab-a'}))).rejects.toThrow('bind this generation');
});
test('stopped/ended generations cannot supply a stale selected speaker to a later reply',async()=>{
 const h=harness(),ctx=h.ctx({characterId:undefined,generationId:undefined});
 h.service.start({generationId:'old',chatId:'group',characterId:'bob'},'owner');h.service.stop('old');
 await expect(h.service.intercept(h.prompt(),ctx)).rejects.toThrow('bind this generation');
 h.service.start({generationId:'old',chatId:'group',characterId:'bob'},'owner');
 await h.service.finish({generationId:'old',chatId:'group',error:'cancelled'},'owner');
 await expect(h.service.intercept(h.prompt(),ctx)).rejects.toThrow('bind this generation');
});
test('legacy dryRun flag never borrows a live speaker or initializes settings',async()=>{
 const h=harness();delete h.chat.metadata[KEY];
 h.service.start({generationId:'one',chatId:'group',characterId:'bob'},'owner');
 await expect(h.service.intercept(h.prompt(),h.ctx({characterId:undefined,generationId:undefined,isDryRun:undefined,dryRun:true}))).rejects.toThrow('bind this generation');
 expect(h.cas).toBe(0);expect(h.writes).toHaveLength(0);
});
const config={enabled:true,seeLast:true,includeMuted:false,minIndex:0,startedAt:100,modes:{},attendance:{}};
function harness(){
 let chat:any={id:'group',metadata:{group:true,character_ids:['alice','bob','narrator'],muted_character_ids:['bob'],[KEY]:structuredClone(config)}};
 const row=(id:string,index:number,present:string[],other:any={})=>({id,index_in_chat:index,is_user:index%2===0,created_at:200,extra:{},metadata:{[KEY]:{v:1,present,locked:false},other:{keep:true}},hidden:false,content:'text '+id,name:'Name',...other});
 let rows:any[]=[row('a',0,['alice']),row('b',1,['bob']),row('c',2,['alice'])],writes:any[]=[],cas=0,failAt=0;
 const api:any={host:{capabilities:{'chat-lean-messages-v1':1,'chat-conditional-metadata-v1':1}},chats:{
  get:async(id:string,user?:string)=>id==='group'&&user!=='foreign'?structuredClone(chat):null,
  compareAndSetMetadata:async(id:string,input:any)=>{cas++;if(JSON.stringify(input.expected_metadata)!==JSON.stringify(chat.metadata))return null;chat.metadata=structuredClone(input.metadata);return structuredClone(chat)}
 },characters:{get:async(id:string)=>({id,name:id,avatar_url:null})},chat:{
  getMessages:async()=>structuredClone(rows),
  updateMessage:async(id:string,mid:string,patch:any)=>{if(failAt&&writes.length+1===failAt)throw Error('save failed');writes.push({id,mid,patch});const m=rows.find(m=>m.id===mid);m.metadata={...m.metadata,[KEY]:structuredClone(patch.ownMetadata)}}
 }};
 const service=new PresenceService(api);
 const ctx=(patch:any={})=>({userId:'owner',chatId:'group',characterId:'bob',generationId:'gen',generationType:'normal',signal:new AbortController().signal,isDryRun:false,...patch});
 const prompt=()=>[{role:'system',content:'Keep instructions'},...rows.map(m=>({role:m.is_user?'user':'assistant',content:'transformed '+m.id,__isChatHistory:true,sourceMessageId:m.id,sourceIndexInChat:m.index_in_chat})),{role:'assistant',content:'prefix',partial:true}] as any[];
 return{api,service,ctx,prompt,rows,writes,get chat(){return chat},get cas(){return cas},set failAt(n:number){failAt=n}};
}
test('attendance follows muted members; explicit overrides and include muted are independent',()=>{
 const h=harness(),s=settings(h.chat);expect(presentNow(h.chat,s)).toEqual(['alice','narrator']);s.attendance.bob='present';s.attendance.alice='away';expect(presentNow(h.chat,s)).toEqual(['bob','narrator']);
});
test('only witnessed messages plus previous message reach the target; prompt instructions and prefix remain',async()=>{
 const h=harness(),result=await h.service.intercept(h.prompt(),h.ctx());expect(result.map(x=>x.content)).toEqual(['Keep instructions','transformed b','transformed c','prefix']);expect(h.writes).toHaveLength(0);
});
test('changing the target changes memory without hiding or modifying chat messages',async()=>{
 const h=harness();const result=await h.service.intercept(h.prompt(),h.ctx({characterId:'alice'}));expect(result.map(x=>x.content)).toEqual(['Keep instructions','transformed a','transformed c','prefix']);expect(h.writes).toHaveLength(0);expect(h.rows[1].hidden).toBe(false);
});
test('regeneration excludes its target and future messages from the previous-message allowance',async()=>{
 const h=harness();const result=await h.service.intercept(h.prompt(),h.ctx({excludeMessageId:'b',generationType:'swipe'}));expect(result.map(x=>x.content)).toEqual(['Keep instructions','transformed a','prefix']);
});
test('omniscient mode sees all history while locks, native hidden and minimum boundaries still win',async()=>{
 const h=harness();h.chat.metadata[KEY].modes.bob='omniscient';h.rows[0].metadata[KEY].locked=true;h.rows[1].hidden=true;
 expect((await h.service.intercept(h.prompt(),h.ctx())).map(x=>x.content)).toEqual(['Keep instructions','transformed c','prefix']);
 h.chat.metadata[KEY].minIndex=3;expect((await h.service.intercept(h.prompt(),h.ctx())).length).toBe(2);
});
test('shared mode requires every currently present member',async()=>{
 const h=harness();h.chat.metadata[KEY].modes.bob='shared';h.chat.metadata[KEY].seeLast=false;h.rows[0].metadata[KEY].present=['alice','narrator'];
 expect((await h.service.intercept(h.prompt(),h.ctx())).map(x=>x.content)).toEqual(['Keep instructions','transformed a','prefix']);
});
test('solo chats, disabled groups, quiet, and impersonation are unchanged',async()=>{
 const h=harness(),p=h.prompt();for(const generationType of ['quiet','impersonate'])expect(await h.service.intercept(p,h.ctx({generationType}))).toBe(p);
 h.chat.metadata[KEY].enabled=false;expect(await h.service.intercept(p,h.ctx())).toBe(p);h.chat.metadata.group=false;expect(await h.service.intercept(p,h.ctx())).toBe(p);
});
test('dry runs never initialize settings or record permanent memories',async()=>{
 const h=harness();delete h.chat.metadata[KEY];await h.service.intercept(h.prompt(),h.ctx({isDryRun:true}));expect(h.cas).toBe(0);await h.service.finish({generationId:'gen',chatId:'group',messageId:'c'},'owner');expect(h.writes).toHaveLength(0);
});
test('source IDs handle duplicate names and transformed content; missing IDs stop filtering rather than leaking',async()=>{
 const h=harness(),p=h.prompt();p[1].content=p[2].content='same';expect((await h.service.intercept(p,h.ctx())).filter(x=>x.content==='same').length).toBe(1);delete p[1].sourceMessageId;expect(h.service.intercept(p,h.ctx())).rejects.toThrow('source-message IDs');
});
test('successful reply remembers the preceding message; failed and stopped generations do not',async()=>{
 const h=harness();await h.service.intercept(h.prompt(),h.ctx());await h.service.finish({generationId:'gen',chatId:'group',messageId:'b'},'owner');expect(h.rows[2].metadata[KEY].present).toContain('bob');
 const fail=harness();await fail.service.intercept(fail.prompt(),fail.ctx());await fail.service.finish({generationId:'gen',chatId:'group',error:'no'},'owner');expect(fail.writes).toHaveLength(0);
 const stopped=harness();await stopped.service.intercept(stopped.prompt(),stopped.ctx());stopped.service.stop('gen');await stopped.service.finish({generationId:'gen',chatId:'group',messageId:'b'},'owner');expect(stopped.writes).toHaveLength(0);
});
test('manual memory edits during generation are preserved',async()=>{
 const h=harness();await h.service.intercept(h.prompt(),h.ctx());await h.service.action('group','owner',{kind:'forget',member:'alice',start:2,end:2});await h.service.finish({generationId:'gen',chatId:'group',messageId:'b'},'owner');expect(h.rows[2].metadata[KEY].present).toEqual([]);
});
test('arrival freezes presence; later mute changes and swipes do not rewrite it',async()=>{
 const h=harness();h.rows[2].metadata={};h.rows[2].extra.character_id='bob';await h.service.capture('group','c','owner');expect(h.rows[2].metadata[KEY].present).toEqual(['alice','narrator','bob']);h.chat.metadata.muted_character_ids=['alice'];await h.service.capture('group','c','owner');expect(h.writes).toHaveLength(1);
});
test('old history is preserved until edited; branch-copied trackers stay linked to IDs, never names',()=>{
 const h=harness();h.rows[0].metadata={};h.rows[0].created_at=50;expect(memory(h.rows[0],h.chat,settings(h.chat)).present).toEqual(['alice','bob','narrator']);expect(memory({...h.rows[1],id:'branch-copy'},h.chat,settings(h.chat)).present).toEqual(['bob']);
});
test('toggle and bulk tools only change this extension metadata, not text or other extension metadata',async()=>{
 const h=harness();await h.service.action('group','owner',{kind:'toggle',messageId:'a',member:'bob'});expect(h.rows[0].metadata[KEY].present).toContain('bob');expect(h.rows[0].metadata.other).toEqual({keep:true});expect(Object.keys(h.writes[0].patch)).toEqual(['ownMetadata']);
 await h.service.action('group','owner',{kind:'forget',member:'*',start:0,end:1});expect(h.rows[0].metadata[KEY].present).toEqual([]);expect(h.rows[2].metadata[KEY].present).toEqual(['alice']);
});
test('copy trackers, transfer memory, and lock/unlock message ranges',async()=>{
 const h=harness();await h.service.action('group','owner',{kind:'copy',source:'a',start:1,end:1});expect(h.rows[1].metadata[KEY].present).toEqual(['alice']);
 await h.service.action('group','owner',{kind:'replace',member:'alice',to:'bob',start:0,end:1});expect(h.rows[0].metadata[KEY].present).toEqual(['bob']);
 await h.service.action('group','owner',{kind:'lock',start:0,end:0});expect(h.rows[0].metadata[KEY].locked).toBe(true);await h.service.action('group','owner',{kind:'unlock',start:0,end:0});expect(h.rows[0].metadata[KEY].locked).toBe(false);
});
test('settings persist in chat metadata and preserve other settings',async()=>{
 const h=harness();h.chat.metadata.theme='pink';await h.service.action('group','owner',{kind:'settings',member:'bob',mode:'omniscient'});expect((await h.service.snapshot('group','owner')).settings?.modes.bob).toBe('omniscient');expect(h.chat.metadata.theme).toBe('pink');
});
test('foreign chat access and malformed actions are rejected before mutation',async()=>{
 const h=harness();await expect(h.service.action('group','foreign',{kind:'toggle',messageId:'a',member:'bob'})).rejects.toThrow('not available');await expect(h.service.action('group','owner',{kind:'forget',member:'other',start:0,end:2})).rejects.toThrow('current group');await expect(h.service.action('group','owner',{kind:'forget',member:'bob',start:-1,end:2})).rejects.toThrow('valid message range');expect(h.writes).toHaveLength(0);
});
test('partial bulk saves report confirmed progress rather than silently succeeding',async()=>{
 const h=harness();h.failAt=2;await expect(h.service.action('group','owner',{kind:'forget',member:'alice',start:0,end:2})).rejects.toThrow('Saved 1 of 3');expect(h.writes).toHaveLength(1);
});

