// Lumiverse adaptation of Presence concepts. AGPL-3.0-or-later.
import type {SpindleAPI,InterceptorContextDTO,LlmMessageDTO} from 'lumiverse-spindle-types';
import {KEY,isGroup,members,settings,presentNow,memory,stored,filterPrompt,strings,type Chat,type Message,type Settings,type Memory} from './model';
export class PresenceService{
 private generations=new Map<string,{generationId:string;chatId:string;characterId:string;userId:string;frontendSessionId?:string;generationType?:string;targetMessageId?:string;at:number}>();
 private queues=new Map<string,Promise<unknown>>();
 private pending=new Map<string,{userId:string;chatId:string;target:string;previous?:string;prior?:string;present:string[];at:number}>();
 constructor(private api:SpindleAPI){}
 start(event:{generationId:string;chatId:string;characterId?:string;frontendSessionId?:string;generationType?:string;targetMessageId?:string},userId?:string){
  if(!event.generationId||!event.chatId||!event.characterId||!userId)return;
  for(const [id,value]of this.generations)if(Date.now()-value.at>600_000)this.generations.delete(id);
  this.generations.set(event.generationId,{...event,characterId:event.characterId,userId,at:Date.now()});
 }
 private generation(ctx:InterceptorContextDTO){
  const candidates=[...this.generations.values()].filter(g=>g.userId===ctx.userId&&g.chatId===ctx.chatId&&Date.now()-g.at<=600_000&&(!ctx.generationId||g.generationId===ctx.generationId)&&(!ctx.frontendSessionId||g.frontendSessionId===ctx.frontendSessionId)&&(!g.generationType||g.generationType===ctx.generationType));
  return candidates.length===1?candidates[0]:undefined;
 }
 private queue<T>(user:string|undefined,id:string,fn:()=>Promise<T>):Promise<T>{
  const key=JSON.stringify([user||'',id]),prior=this.queues.get(key)||Promise.resolve();
  const next=prior.catch(()=>{}).then(fn);this.queues.set(key,next);
  void next.finally(()=>{if(this.queues.get(key)===next)this.queues.delete(key)}).catch(()=>{});return next;
 }
 private compatible(){
  const caps=this.api.host.capabilities;
  if(!caps['chat-lean-messages-v1']||!caps['chat-conditional-metadata-v1'])throw Error('Presence needs a newer Lumiverse with message metadata and conditional chat settings support.');
 }
 private async chat(id:string,user?:string){
  const c=await this.api.chats.get(id,user);
  if(!c)throw Error('Chat not found or not available to this account.');return c as Chat;
 }
 private async config(c:Chat,user?:string):Promise<Settings>{
  this.compatible();
  let s=settings(c);if(s.startedAt)return s;
  return this.changeSettings(c.id,user,{startedAt:Math.floor(Date.now()/1000)});
 }
 private async changeSettings(id:string,user:string|undefined,patch:Partial<Settings>){
  for(let i=0;i<4;i++){
   const c=await this.chat(id,user);const next={...settings(c),...patch};
   if(await this.api.chats.compareAndSetMetadata(id,{expected_metadata:c.metadata,metadata:{...c.metadata,[KEY]:next}},user))return next;
  }
  throw Error('The chat changed while saving. Please try again.');
 }
 private async rows(id:string){return (await this.api.chat.getMessages(id)).sort((a,b)=>a.index_in_chat-b.index_in_chat) as Message[]}
 private async write(id:string,m:Message,value:Memory){await this.api.chat.updateMessage(id,m.id,{ownMetadata:value});m.metadata={...m.metadata,[KEY]:value}}
 async snapshot(id:string,user?:string,offset?:number){
  return this.queue(user,id,async()=>{
   const c=await this.chat(id,user);if(!isGroup(c))return {chatId:id,group:false};
   const s=await this.config(c,user),rows=await this.rows(id);
   const chars=await Promise.all(members(c).map(async member=>{const ch=await this.api.characters.get(member,user);return{id:member,name:ch?.name||'Removed character',avatar:ch?.avatar_url||null,muted:strings(c.metadata.muted_character_ids).includes(member)}}));
   const end=offset===undefined?rows.length:Math.max(0,Math.min(rows.length,offset));
   return{chatId:id,group:true,settings:s,characters:chars,total:rows.length,start:Math.max(0,end-40),trackers:rows.map(m=>({id:m.id,index:m.index_in_chat,name:m.name,memory:memory(m,c,s)})),messages:rows.slice(Math.max(0,end-40),end).map(m=>({id:m.id,index:m.index_in_chat,name:m.name,text:m.content.slice(0,400),memory:memory(m,c,s)}))};
  });
 }
 async action(id:string,user:string|undefined,action:any){
  return this.queue(user,id,async()=>{
   const c=await this.chat(id,user);if(!isGroup(c))throw Error('Presence only changes group chats.');
   const s=await this.config(c,user),ids=members(c);
   if(action.kind==='settings'){
    const patch:Partial<Settings>={};
    for(const k of ['enabled','seeLast','includeMuted'] as const)if(typeof action[k]==='boolean')patch[k]=action[k];
    if(action.minIndex!==undefined){if(!Number.isSafeInteger(action.minIndex)||action.minIndex<0)throw Error('Invalid minimum message.');patch.minIndex=action.minIndex;}
    if(action.member){if(!ids.includes(action.member))throw Error('Choose a current group member.');
     if(['tracked','omniscient','shared'].includes(action.mode))patch.modes={...s.modes,[action.member]:action.mode};
     if(['auto','present','away'].includes(action.attendance))patch.attendance={...s.attendance,[action.member]:action.attendance};
    }
    await this.changeSettings(id,user,patch);return;
   }
   const rows=await this.rows(id);
   if(action.kind==='toggle'){
    if(!ids.includes(action.member))throw Error('Choose a current group member.');
    const m=rows.find(m=>m.id===action.messageId);if(!m)throw Error('Message no longer exists.');
    const old=memory(m,c,s),present=new Set(old.present);present.has(action.member)?present.delete(action.member):present.add(action.member);
    await this.write(id,m,{...old,present:[...present]});return;
   }
   if(!['remember','forget','lock','unlock','copy','replace'].includes(action.kind))throw Error('Unknown Presence action.');
   if(!Number.isSafeInteger(action.start)||!Number.isSafeInteger(action.end)||action.start<0||action.end<action.start)throw Error('Choose a valid message range.');
   const selected=rows.filter(m=>m.index_in_chat>=action.start&&m.index_in_chat<=action.end);
   if(!selected.length)throw Error('No messages in that range.');
   if(['remember','forget','replace'].includes(action.kind)&&action.member!=='*'&&!ids.includes(action.member))throw Error('Choose a current group member.');
   if(action.kind==='replace'&&(!ids.includes(action.to)||action.to===action.member||action.member==='*'))throw Error('Choose two different group members.');
   const source=action.kind==='copy'?rows.find(m=>m.id===action.source):null;
   if(action.kind==='copy'&&!source)throw Error('Choose a source message.');
   let done=0;
   try{for(const m of selected){
    const old=memory(m,c,s),present=new Set(old.present);let value=old;
    if(action.kind==='copy')value={...memory(source!,c,s)};
    else if(action.kind==='lock'||action.kind==='unlock')value={...old,locked:action.kind==='lock'};
    else{
     const targets=action.member==='*'?ids:[action.member];
     if(action.kind==='replace'){if(present.has(action.member)){present.add(action.to);if(action.forget!==false)present.delete(action.member)}}
     else for(const member of targets)action.kind==='remember'?present.add(member):present.delete(member);
     value={...old,present:[...present]};
    }
    await this.write(id,m,value);done++;
   }}catch(e){throw Error('Saved '+done+' of '+selected.length+' messages. '+String((e as Error).message||e))}
  });
 }
 async capture(id:string,messageId:string,user?:string){
  return this.queue(user,id,async()=>{
   const c=await this.chat(id,user);if(!isGroup(c))return;const s=await this.config(c,user);if(!s.enabled)return;
   const m=(await this.rows(id)).find(m=>m.id===messageId);if(!m||stored(m))return;
   const speaker=typeof m.extra?.character_id==='string'?m.extra.character_id:null;
   await this.write(id,m,{v:1,present:strings([...presentNow(c,s),...(speaker?[speaker]:[])]),locked:false});
  });
 }
 async intercept(prompt:LlmMessageDTO[],ctx:InterceptorContextDTO){
  if(ctx.signal.aborted||!['normal','continue','swipe','regenerate'].includes(ctx.generationType))return prompt;
  // Finish any arrival/manual-memory writes before inspecting the same chat.
  return this.queue(ctx.userId,ctx.chatId,async()=>{
   const c=await this.chat(ctx.chatId,ctx.userId);if(!isGroup(c))return prompt;
   if(!settings(c).enabled)return prompt;
   const dryRun=ctx.isDryRun===true||(ctx as any).dryRun===true;
   this.compatible();const s=dryRun?settings(c):await this.config(c,ctx.userId);
   const generation=dryRun?undefined:this.generation(ctx);
   const target=ctx.characterId&&members(c).includes(ctx.characterId)?ctx.characterId:generation?.characterId;
   if(!target||!members(c).includes(target))throw Error('Presence could not bind this generation to its group speaker. Restart the reply after updating/restarting Presence.');
   const exclude=ctx.excludeMessageId||(ctx.generationType!=='continue'?generation?.targetMessageId:undefined);
   const rows=await this.rows(ctx.chatId),cut=exclude?rows.findIndex(m=>m.id===exclude):-1,history=cut<0?rows:rows.slice(0,cut);
   const filtered=filterPrompt(prompt,rows,c,s,target,exclude);
   const generationId=ctx.generationId||generation?.generationId;
   if(!dryRun&&generationId){
    for(const [key,value]of this.pending)if(Date.now()-value.at>600_000)this.pending.delete(key);
    const previous=history.at(-1),record=previous?memory(previous,c,s):null;
    this.pending.set(generationId,{userId:ctx.userId,chatId:ctx.chatId,target,previous:s.seeLast&&record&&!record.locked&&previous!.index_in_chat>=s.minIndex&&!previous!.hidden?previous?.id:undefined,prior:record?JSON.stringify(record):undefined,present:strings([...presentNow(c,s),target]),at:Date.now()});
   }return filtered;
  });
 }
 async finish(event:{generationId:string;chatId:string;messageId?:string;error?:string},user?:string){
  const p=this.pending.get(event.generationId);this.pending.delete(event.generationId);
  this.generations.delete(event.generationId);
  if(!p||p.chatId!==event.chatId||event.error||!event.messageId||(user&&p.userId!==user))return;
  return this.queue(p.userId,p.chatId,async()=>{
   const c=await this.chat(p.chatId,p.userId),s=settings(c),rows=await this.rows(p.chatId);
   const previous=rows.find(m=>m.id===p.previous);
   if(previous){const old=memory(previous,c,s);if(JSON.stringify(old)===p.prior&&!old.locked)await this.write(p.chatId,previous,{...old,present:strings([...old.present,p.target])})}
   const reply=rows.find(m=>m.id===event.messageId);
   if(reply){const old=stored(reply);if(!old)await this.write(p.chatId,reply,{v:1,present:p.present,locked:false});else if(!old.locked&&!old.present.includes(p.target))await this.write(p.chatId,reply,{...old,present:strings([...old.present,p.target])})}
  });
 }
 stop(id:string){this.pending.delete(id);this.generations.delete(id)}
}

