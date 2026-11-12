import {describe,it,expect,vi} from 'vitest';
import {Api,TelegramClient} from 'teleproto';
import bigInt from 'big-integer';
import {TelegramNetworkAdapter} from '../src/telegram-adapter.js';
import {TelegramLoginError} from '../src/telegram-login-error.js';
function setup(){const adapter=new TelegramNetworkAdapter({apiId:1234,apiHash:'a'.repeat(32)});const client=(adapter as unknown as {client:TelegramClient}).client;vi.spyOn(client,'connect').mockResolvedValue(true);vi.spyOn(client,'checkAuthorization').mockResolvedValue(true);vi.spyOn(client,'destroy').mockResolvedValue();return{adapter,client};}
describe('adaptador Telegram sem leituras globais ou escrita de mensagens',()=>{
 it('revalidação de mídia usa RPC limitado e cancelável, sem consulta de autorização extra',async()=>{
  const {adapter,client}=setup();vi.spyOn(client,'connected','get').mockReturnValue(true);
  const invoke=vi.spyOn(client,'invoke').mockResolvedValue(new Api.messages.ChannelMessages({pts:1,count:0,messages:[],topics:[],chats:[],users:[]}));
  const signal=new AbortController().signal;expect(await adapter.message({key:'10',access:'456',name:'Canal'},17,signal)).toBeUndefined();expect(client.checkAuthorization).not.toHaveBeenCalled();expect(invoke.mock.calls[0]?.[0]).toBeInstanceOf(Api.channels.GetMessages);expect(invoke.mock.calls[0]?.[2]).toMatchObject({abortSignal:signal,timeout:15000,maxRetryCount:0,floodSleepThreshold:0});
  const controller=new AbortController();controller.abort();await expect(adapter.message({key:'10',access:'456',name:'Canal'},17,controller.signal)).rejects.toThrow();expect(invoke).toHaveBeenCalledTimes(1);await adapter.close();
 });
 it('download usa a mensagem exata com RPC cancelável e corta o último bloco no intervalo solicitado',async()=>{
  const {adapter,client}=setup();vi.spyOn(client,'connected','get').mockReturnValue(true);
  const filename='Aurora.S01E02.PT-BR.mp4';
  const document=new Api.Document({id:bigInt(123),accessHash:bigInt(456),fileReference:Buffer.alloc(0),date:0,mimeType:'video/mp4',size:bigInt(10),dcId:2,attributes:[new Api.DocumentAttributeFilename({fileName:filename})]});
  const message=new Api.Message({id:17,peerId:new Api.PeerChannel({channelId:bigInt(10)}),date:0,message:'Áudio: Português',media:new Api.MessageMediaDocument({document})});
  const invoke=vi.spyOn(client,'invoke').mockResolvedValue(new Api.messages.ChannelMessages({pts:1,count:1,messages:[message],topics:[],chats:[],users:[]}));
  const iterator=vi.spyOn(client,'iterDownload').mockImplementation(async function*(){yield Buffer.from('3456789');});
  const signal=new AbortController().signal;const chunks=[];
  for await(const part of adapter.download({key:'10',access:'456',name:'Canal'},17,{messageId:17,documentId:'123',filename,text:'',size:10},3,6,signal))chunks.push(part);
  expect(Buffer.concat(chunks).toString()).toBe('3456');expect(invoke.mock.calls[0]?.[0]).toBeInstanceOf(Api.channels.GetMessages);expect(invoke.mock.calls[0]?.[2]).toMatchObject({abortSignal:signal,timeout:15000,maxRetryCount:0});expect(iterator.mock.calls[0]?.[1]).toMatchObject({offset:3,limit:4,requestSize:256*1024,signal});await adapter.close();
 });
 it('download não começa quando o documento foi substituído ou o pedido já foi cancelado',async()=>{
  const {adapter,client}=setup();vi.spyOn(client,'connected','get').mockReturnValue(true);
  const invoke=vi.spyOn(client,'invoke').mockResolvedValue(new Api.messages.ChannelMessages({pts:1,count:0,messages:[],topics:[],chats:[],users:[]}));const bytes=vi.spyOn(client,'iterDownload');
  const file={messageId:17,documentId:'123',filename:'Video.mp4',text:'',size:10};
  await expect(adapter.download({key:'10',access:'456',name:'Canal'},17,file,0,9,new AbortController().signal).next()).rejects.toThrow('FILE_CHANGED');
  const controller=new AbortController();controller.abort();await expect(adapter.download({key:'10',access:'456',name:'Canal'},17,file,0,9,controller.signal).next()).rejects.toThrow();expect(invoke).toHaveBeenCalledTimes(1);expect(bytes).not.toHaveBeenCalled();await adapter.close();
 });
 it('lê links de texto oculto, botão e encaminhamento mesmo sem vídeo',async()=>{
  const {adapter,client}=setup();const m=new Api.Message({id:1,peerId:new Api.PeerChannel({channelId:bigInt(10)}),date:0,message:'Aurora de Vidro',entities:[new Api.MessageEntityTextUrl({offset:0,length:6,url:'https://t.me/destino_publico/7'})],replyMarkup:new Api.ReplyInlineMarkup({rows:[new Api.KeyboardInlineButtonRow({buttons:[new Api.KeyboardInlineButton({text:'Episódios',type:new Api.InlineButtonTypeUrl({url:'https://t.me/destino_botao/8'})})]})]}),fwdFrom:new Api.MessageFwdHeader({date:0,fromId:new Api.PeerChannel({channelId:bigInt(20)}),channelPost:9})});
  vi.spyOn(client,'getMessages').mockResolvedValue([m] as never);const posts=await adapter.inspect({key:'10',access:'456',name:'Índice'},'Aurora');expect(posts[0]!.file).toBeUndefined();expect(posts[0]!.links).toEqual(['https://t.me/destino_publico/7','https://t.me/destino_botao/8','https://t.me/c/20/9']);await adapter.close();
 });
 it('leitura de destino pede somente o ID vinculado no peer fornecido',async()=>{const {adapter,client}=setup();const messages=vi.spyOn(client,'getMessages').mockResolvedValue([] as never);await adapter.message({key:'20',access:'456',name:'Destino'},7);expect(messages.mock.calls[0]![1]).toEqual({ids:[7]});expect((messages.mock.calls[0]![0] as Api.InputPeerChannel).channelId.toString()).toBe('20');await adapter.close();});
 it('autorização pública resolve apenas canal, sem inscrição e sem contatos pessoais',async()=>{const {adapter,client}=setup();const channel=new Api.Channel({id:bigInt(20),accessHash:bigInt(456),username:'destino_publico',title:'Destino',photo:new Api.ChatPhotoEmpty(),date:0});const invoke=vi.spyOn(client,'invoke').mockResolvedValue(new Api.contacts.ResolvedPeer({peer:new Api.PeerChannel({channelId:bigInt(20)}),chats:[channel],users:[]}));expect(await adapter.resolvePublic('destino_publico')).toMatchObject({key:'20',username:'destino_publico'});expect(invoke).toHaveBeenCalledTimes(1);expect(invoke.mock.calls[0]![0]).toBeInstanceOf(Api.contacts.ResolveUsername);await adapter.close();});
 it('regressão real do executor RPC: zero tentativas não envia; configuração atual envia',async()=>{
  const {adapter,client}=setup();const internals=client as unknown as {_requestRetries:number;_sender:unknown;_connectedDeferred:{resolve:()=>void}};
  const result=new Api.NearestDc({country:'BR',thisDc:2,nearestDc:2});const enqueue=vi.fn((state:{resolve:(value:unknown)=>void})=>state.resolve(result));
  internals._sender={userDisconnected:false,addStateToQueue:enqueue};internals._connectedDeferred.resolve();const attempts=internals._requestRetries;
  internals._requestRetries=0;await expect(client.invoke(new Api.help.GetNearestDc())).rejects.toThrow('Request was unsuccessful 0 time(s)');expect(enqueue).not.toHaveBeenCalled();
  internals._requestRetries=attempts;expect(await client.invoke(new Api.help.GetNearestDc())).toBe(result);expect(enqueue).toHaveBeenCalledTimes(1);await adapter.close();
 });
 it('preserva causa reconhecida do onError sem retornar parâmetros privados',async()=>{const {adapter,client}=setup();vi.spyOn(client,'start').mockImplementation(async(params)=>{await (params as {onError:(e:Error)=>Promise<boolean>}).onError(Object.assign(new Error('payload-private-phone'),{errorMessage:'API_ID_INVALID'}));throw new Error('AUTH_USER_CANCEL');});const work=adapter.login('+5511999999999',async()=>'',new AbortController().signal);await expect(work).rejects.toBeInstanceOf(TelegramLoginError);await expect(work).rejects.toMatchObject({failure:{code:'app-credentials'}});await expect(work).rejects.not.toThrow('payload-private-phone');await adapter.close();});
 it('encerra sessão já revogada sem impedir limpeza local',async()=>{const {adapter,client}=setup();vi.mocked(client.checkAuthorization).mockResolvedValue(false);const invoke=vi.spyOn(client,'invoke');await expect(adapter.logout()).resolves.toBeUndefined();expect(invoke).not.toHaveBeenCalled();await adapter.close();});
 it('401 no logout é revogação; falha de rede continua sendo erro',async()=>{const {adapter,client}=setup();const invoke=vi.spyOn(client,'invoke').mockRejectedValueOnce({code:401}).mockRejectedValueOnce({code:500});await expect(adapter.logout()).resolves.toBeUndefined();await expect(adapter.logout()).rejects.toEqual({code:500});expect(invoke.mock.calls.every(args=>args[0] instanceof Api.auth.LogOut)).toBe(true);await adapter.close();});
 it('lista somente canais acessíveis; não devolve contatos/conversas pessoais',async()=>{const {adapter,client}=setup();vi.spyOn(client,'getDialogs').mockResolvedValue([
  {entity:new Api.Channel({id:bigInt(12),accessHash:bigInt(456),title:'Privado A',photo:new Api.ChatPhotoEmpty(),date:0})},
  {entity:new Api.User({id:bigInt(22),firstName:'Contato pessoal'})},
  {entity:new Api.Channel({id:bigInt(13),accessHash:bigInt(457),title:'Canal abandonado',left:true,photo:new Api.ChatPhotoEmpty(),date:0})}
 ] as never);expect((await adapter.channels()).items).toEqual([{key:'12',access:'456',name:'Privado A'}]);await adapter.close();});
 it('busca usa o peer exato selecionado e limita a 20 mensagens, sem resolver usuário arbitrário',async()=>{const {adapter,client}=setup();const messages=vi.spyOn(client,'getMessages').mockResolvedValue([] as never);const invoke=vi.spyOn(client,'invoke');await adapter.search({key:'12',access:'456',name:'Privado A'},'Aurora de Vidro');const peer=messages.mock.calls[0]![0] as Api.InputPeerChannel;expect(peer.channelId.toString()).toBe('12');expect(peer.accessHash.toString()).toBe('456');expect(messages.mock.calls[0]![1]).toEqual({search:'Aurora de Vidro',limit:20});expect(invoke).not.toHaveBeenCalled();await adapter.close();});
});
