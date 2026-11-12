import {describe,it,expect} from 'vitest';
import {loginFailure} from '../src/telegram-login-error.js';
describe('diagnóstico de login por lista permitida',()=>{
 it.each([
  ['API_ID_INVALID','app-credentials'],['API_ID_PUBLISHED_FLOOD','app-restricted'],['PHONE_NUMBER_INVALID','phone-invalid'],['PHONE_NUMBER_BANNED','phone-restricted'],['PHONE_CODE_INVALID','code-invalid'],['PHONE_CODE_EXPIRED','code-expired'],['PASSWORD_HASH_INVALID','password-invalid'],['AUTH_RESTART','auth-restart'],['SESSION_REVOKED','session-revoked'],['UPDATE_APP_TO_LOGIN','client-update'],['CAPTCHA_REQUIRED','captcha-required'],
 ])('identifica %s sem expor o texto original', (errorMessage,code)=>{const result=loginFailure({errorMessage,message:'secret-number-hash-session'});expect(result.code).toBe(code);expect(JSON.stringify(result)).not.toContain('secret-number-hash-session');});
 it('limite fornece pausa numérica sem ecoar mensagem',()=>{expect(loginFailure({errorMessage:'FLOOD_WAIT_180',seconds:180,message:'private'})).toMatchObject({code:'rate-limited',retryAfterSeconds:180});});
 it('erros desconhecidos jamais vazam mensagem/stack/argumentos',()=>{const result=loginFailure({errorMessage:'API_ID_INVALID private-data',message:'https://private.invalid/secret',stack:'secret',phoneNumber:'secret'});expect(result.code).toBe('unknown');expect(JSON.stringify(result)).not.toMatch(/private|https|secret/);});
 it.each(['ETIMEDOUT','ENOTFOUND','ECONNREFUSED'])('identifica rede %s',code=>{expect(loginFailure({code,message:'private'}).code).toBe('network');});
 it('distingue e-mail não suportado de telefone incorreto',()=>{expect(loginFailure(new Error('Telegram requires a login email for this account: private')).code).toBe('email-required');});
 it('identifica a configuração de zero envios',()=>{expect(loginFailure(new Error('Request was unsuccessful 0 time(s)')).code).toBe('client-configuration');});
});
