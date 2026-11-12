/** Whitelisted diagnostics only: never expose RPC messages, arguments or credentials. */
export interface LoginFailure {code:string;message:string;retryAfterSeconds?:number;}
export class TelegramLoginError extends Error {
 constructor(readonly failure:LoginFailure){super(failure.message);this.name='TelegramLoginError';}
}
export function loginFailure(error:unknown):LoginFailure{
 if(error instanceof TelegramLoginError)return error.failure;
 const e=error as {errorMessage?:unknown;message?:unknown;code?:unknown;seconds?:unknown}|null;
 const rpc=typeof e?.errorMessage==='string'?e.errorMessage:'';
 const message=typeof e?.message==='string'?e.message:'';
 const known:Record<string,[string,string]>={
  API_ID_INVALID:['app-credentials','O Telegram recusou o API ID/API hash. Confira os valores do aplicativo na página oficial.'],
  API_ID_PUBLISHED_FLOOD:['app-restricted','O Telegram limitou as credenciais deste aplicativo. Use as credenciais do aplicativo criado por você.'],
  PHONE_NUMBER_INVALID:['phone-invalid','O Telegram recusou o telefone. Use +, código do país, DDD e número, sem zero de operadora.'],
  PHONE_NUMBER_BANNED:['phone-restricted','O Telegram informou uma restrição para este número. Confira a conta pelo aplicativo oficial.'],
  PHONE_CODE_INVALID:['code-invalid','O Telegram recusou o código de login. Cancele esta conexão e confira o código da nova tentativa.'],
  PHONE_CODE_EXPIRED:['code-expired','O código de login expirou. Cancele esta conexão antes de solicitar outro.'],
  PHONE_CODE_EMPTY:['code-invalid','O código de login está vazio.'],
  PASSWORD_HASH_INVALID:['password-invalid','O Telegram recusou a senha de verificação em duas etapas.'],
  AUTH_RESTART:['auth-restart','O Telegram pediu para reiniciar a conexão. Cancele a tentativa atual antes de tentar novamente.'],
  SESSION_REVOKED:['session-revoked','Esta sessão foi revogada no Telegram. Conecte novamente.'],
  AUTH_KEY_UNREGISTERED:['session-revoked','A sessão não está autorizada no Telegram. Conecte novamente.'],
  UPDATE_APP_TO_LOGIN:['client-update','O Telegram exige uma atualização do cliente para este login.'],
 };
 const key=known[rpc]??known[message];if(key)return{code:key[0],message:key[1]};
 if(/^FLOOD_(?:WAIT|PREMIUM_WAIT|TEST_PHONE_WAIT)_?\d*$/.test(rpc)||rpc==='PHONE_NUMBER_FLOOD'||rpc==='PHONE_PASSWORD_FLOOD'||typeof e?.seconds==='number'&&e.seconds>0){
  const raw=typeof e?.seconds==='number'?e.seconds:Number(rpc.match(/_(\d+)$/)?.[1]);const seconds=Number.isFinite(raw)&&raw>0?Math.min(Math.ceil(raw),604800):undefined;
  return{code:'rate-limited',message:seconds?`O Telegram pediu uma pausa de ${seconds} segundos. Aguarde antes de tentar novamente.`:'O Telegram limitou as tentativas de login. Aguarde antes de tentar novamente.',...(seconds?{retryAfterSeconds:seconds}:{retryAfterSeconds:300})};
 }
 if(/^Telegram (?:requires a login email|sent the login code to the account email)/.test(message))return{code:'email-required',message:'O Telegram solicitou confirmação por e-mail. Este fluxo ainda não está disponível no Atlas.'};
 if(message.startsWith('Telegram requires a payment'))return{code:'official-app-required',message:'O Telegram exigiu uma etapa de envio de código disponível apenas no aplicativo oficial.'};
 if(/RECAPTCHA|CAPTCHA/.test(rpc))return{code:'captcha-required',message:'O Telegram solicitou uma verificação humana que este fluxo ainda não oferece.'};
 if(/^Request was unsuccessful 0 time\(s\)$/.test(message))return{code:'client-configuration',message:'O cliente do Atlas não enviou o pedido por uma configuração inválida. Atualize o serviço.'};
 if(['ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','EAI_AGAIN','ENOTFOUND'].includes(String(e?.code))||/^(TIMEOUT|Timeout|Connection timed out|Not connected|Cannot send requests while disconnected)/.test(message))return{code:'network',message:'Não foi possível comunicar com o Telegram. Confira a conexão; o telefone ainda não foi confirmado como causa.'};
 return{code:'unknown',message:'O login falhou sem uma causa reconhecida. Nenhum detalhe privado foi exibido; é necessário investigar o cliente.'};
}
