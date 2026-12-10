import type {SpindleAPI,GenerationEndedPayloadDTO} from 'lumiverse-spindle-types';
import {PresenceService} from './service';
declare const spindle:SpindleAPI;
const service=new PresenceService(spindle);
spindle.on('GENERATION_STARTED',(event,user)=>service.start(event,user));
spindle.registerInterceptor((messages,ctx)=>service.intercept(messages,ctx),{priority:900,required:true});
spindle.on('MESSAGE_SENT',(payload:any,user)=>{if(payload?.chatId&&payload.message?.id)void service.capture(payload.chatId,payload.message.id,user).catch(e=>spindle.sendToFrontend({type:'presence-error',chatId:payload.chatId,error:String(e.message||e)},user))});
spindle.on('GENERATION_ENDED',(event,user)=>{void service.finish(event as GenerationEndedPayloadDTO,user).catch(e=>spindle.sendToFrontend({type:'presence-error',chatId:event.chatId,error:String(e.message||e)},user))});
spindle.on('GENERATION_STOPPED',event=>service.stop(event.generationId));
spindle.onFrontendMessage((payload:any,user,session)=>{
 if(payload?.type!=='presence'||typeof payload.chatId!=='string'||typeof payload.requestId!=='string')return;
 void(async()=>{
  try{
   if(payload.action)await service.action(payload.chatId,user,payload.action);
   const data=await service.snapshot(payload.chatId,user,Number.isSafeInteger(payload.offset)?payload.offset:undefined);
   spindle.sendToFrontend({type:'presence-result',requestId:payload.requestId,data},user,session?{frontendSessionId:session}:undefined);
  }catch(e){spindle.sendToFrontend({type:'presence-result',requestId:payload.requestId,error:String((e as Error).message||e)},user,session?{frontendSessionId:session}:undefined)}
 })();
});

