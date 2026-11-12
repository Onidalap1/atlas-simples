export interface TelegramSelection {source:'telegram-account';token:string;filename:string;size:number;}
export interface TelegramMediaFile {filename:string;size:number;read(start:number,end:number,signal:AbortSignal):AsyncGenerator<Buffer>;}
export class TelegramMediaError extends Error {
    constructor(readonly reason:'expired'|'changed'|'busy'|'unavailable', readonly status=reason==='busy'?503:reason==='unavailable'?502:410) {
        super(reason==='busy'?'Há leituras Telegram em andamento. Aguarde e tente novamente.':reason==='unavailable'?'Não foi possível ler o arquivo no Telegram. Tente novamente ou escolha outra fonte.':'Esta seleção Telegram expirou ou mudou. Refaça a busca.');
    }
}
export interface ByteRange {start:number;end:number;partial:boolean;}
/** A single byte range only. Never buffers the file or interprets a multipart body. */
export function byteRange(header:string|undefined, size:number):ByteRange|undefined {
    if(!Number.isSafeInteger(size)||size<1)return;
    if(header===undefined)return{start:0,end:size-1,partial:false};
    if(header.length>120)return;
    const match=/^bytes=(\d*)-(\d*)$/i.exec(header.trim());
    if(!match||(!match[1]&&!match[2]))return;
    if(!match[1]){
        const suffix=Number(match[2]);if(!Number.isSafeInteger(suffix)||suffix<1)return;
        return{start:Math.max(0,size-suffix),end:size-1,partial:true};
    }
    const start=Number(match[1]),end=match[2]?Number(match[2]):size-1;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)return;
    return{start,end:Math.min(end,size-1),partial:true};
}
export const telegramContentType=(filename:string):string=>({mp4:'video/mp4',m4v:'video/mp4',mkv:'video/x-matroska',webm:'video/webm',mov:'video/quicktime',avi:'video/x-msvideo'}[filename.split('.').at(-1)?.toLowerCase()??'']??'application/octet-stream');
