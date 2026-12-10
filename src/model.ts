// Presence for Lumiverse, 2026-12-10. AGPL-3.0-or-later.
export const KEY='lumiverse_presence';
export type Mode='tracked'|'omniscient'|'shared';
export interface Settings {enabled:boolean;seeLast:boolean;includeMuted:boolean;minIndex:number;startedAt:number;modes:Record<string,Mode>;attendance:Record<string,'auto'|'present'|'away'>}
export interface Memory {v:1;present:string[];locked:boolean}
export interface Chat {id:string;metadata:Record<string,any>}
export interface Message {id:string;index_in_chat:number;is_user:boolean;created_at:number;extra:Record<string,any>;metadata?:Record<string,any>;hidden?:boolean;content:string;name:string}
export const strings=(x:unknown):string[]=>Array.isArray(x)?[...new Set(x.filter((v):v is string=>typeof v==='string'&&v.length>0))]:[];
export const isGroup=(c:Chat)=>c.metadata.group===true||c.metadata.group===1;
export const members=(c:Chat)=>strings(c.metadata.character_ids);
export function settings(c:Chat):Settings{
 const x=c.metadata[KEY]||{};
 return {enabled:x.enabled!==false,seeLast:x.seeLast!==false,includeMuted:x.includeMuted===true,minIndex:Number.isSafeInteger(x.minIndex)&&x.minIndex>=0?x.minIndex:0,startedAt:typeof x.startedAt==='number'?x.startedAt:0,modes:x.modes&&typeof x.modes==='object'?x.modes:{},attendance:x.attendance&&typeof x.attendance==='object'?x.attendance:{}};
}
export function presentNow(c:Chat,s:Settings):string[]{
 const muted=new Set(strings(c.metadata.muted_character_ids));
 return members(c).filter(id=>s.attendance[id]==='present'||(s.attendance[id]!=='away'&&(s.includeMuted||!muted.has(id))));
}
export function stored(m:Message):Memory|null{
 const x=m.metadata?.[KEY]??m.extra?.spindle_metadata?.[KEY];
 return x?.v===1&&Array.isArray(x.present)?{v:1,present:strings(x.present),locked:x.locked===true}:null;
}
export function memory(m:Message,c:Chat,s:Settings):Memory{
 const saved=stored(m);if(saved)return saved;
 // Preserve pre-install history. New messages get their witnessed set frozen on arrival.
 const present=m.created_at<=s.startedAt||!s.startedAt?members(c):presentNow(c,s);
 const speaker=typeof m.extra?.character_id==='string'?m.extra.character_id:null;
 return {v:1,present:strings([...present,...(speaker?[speaker]:[])]),locked:false};
}
export function filterPrompt<T extends {__isChatHistory?:boolean;sourceMessageId?:string;sourceIndexInChat?:number}>(prompt:T[],rows:Message[],c:Chat,s:Settings,target:string,excludeId?:string):T[]{
 const ordered=[...rows].sort((a,b)=>a.index_in_chat-b.index_in_chat);
 const cut=excludeId?ordered.findIndex(m=>m.id===excludeId):-1;
 const history=cut<0?ordered:ordered.slice(0,cut);
 const byId=new Map(history.map(m=>[m.id,m]));
 const last=history.at(-1)?.id;
 return prompt.filter(turn=>{
  if(!turn.__isChatHistory)return true;
  if(!turn.sourceMessageId)throw Error('Presence requires source-message IDs. Update Lumiverse before using group-memory filtering.');
  const m=byId.get(turn.sourceMessageId);if(!m)return false;
  const record=memory(m,c,s);
  if(m.hidden||m.extra?.hidden===true||record.locked||m.index_in_chat<s.minIndex)return false;
  if(s.modes[target]==='omniscient')return true;
  if(s.seeLast&&m.id===last)return true;
  if(s.modes[target]==='shared')return presentNow(c,s).every(id=>record.present.includes(id));
  return record.present.includes(target);
 });
}

