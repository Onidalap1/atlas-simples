import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { Logger, LogLevel } from 'telegram/extensions/Logger.js';
import { TgError, tgLabel, type TgApi, type TgConnect, type TgMessage } from './telegram.js';
import type { LoginConnect, LoginDriver } from './telegram-login.js';

/**
 * Frente AW: a única parte que fala MTProto (GramJS 2.26.22, o mesmo do teste real da frente AT). Os testes não
 * passam por aqui (Telegram falso em `test/fake-telegram.ts`). Sem log da biblioteca; erro sai só como rótulo.
 * O GramJS foi arquivado (sucessor: `teleproto`, quase compatível): trocar é só este arquivo.
 */
const quiet = () => new Logger(LogLevel.NONE);

function newClient(apiId: number, apiHash: string, session = ''): TelegramClient {
  return new TelegramClient(new StringSession(session), apiId, apiHash, {
    connectionRetries: 2,
    baseLogger: quiet(),
    // FloodWait nunca vira espera escondida dentro do prazo de 8 s: vira erro com rótulo e a conta pausa.
    floodSleepThreshold: 0,
    deviceModel: 'Atlas (addon)',
    appVersion: '1.0',
    systemVersion: 'servidor',
  });
}

const asTg = (e: unknown) => new TgError(tgLabel(e), typeof (e as { seconds?: unknown })?.seconds === 'number' ? (e as { seconds: number }).seconds : undefined);

function attr(doc: Api.Document, kind: string): Api.TypeDocumentAttribute | undefined {
  return doc.attributes.find(a => a.className === kind);
}

/** Conecta com a sessão do link. Só lê. */
export const gramjsConnect: TgConnect = async c => {
  const client = newClient(c.apiId, c.apiHash, c.session);
  try { await client.connect(); } catch (e) { await client.destroy().catch(() => undefined); throw asTg(e); }
  const api: TgApi = {
    async search(channel, text, limit) {
      try {
        const msgs = await client.getMessages(channel, { search: text, limit });
        return msgs.flatMap((m): TgMessage[] => {
          const doc = m.media instanceof Api.MessageMediaDocument && m.media.document instanceof Api.Document ? m.media.document : undefined;
          const name = doc ? (attr(doc, 'DocumentAttributeFilename') as Api.DocumentAttributeFilename | undefined)?.fileName : undefined;
          return [{ id: m.id, text: m.message ?? '', ...(name ? { fileName: name } : {}), ...(doc ? { size: Number(doc.size), mime: doc.mimeType } : {}) }];
        });
      } catch (e) { throw asTg(e); }
    },
    async close() { await client.destroy().catch(() => undefined); },
  };
  return api;
};

/** Login (telefone ou QR) só durante o pedido; a sessão volta para ser cifrada no link e o cliente é fechado. */
export const gramjsLogin: LoginConnect = async (apiId, apiHash) => {
  const client = newClient(apiId, apiHash);
  try { await client.connect(); } catch (e) { await client.destroy().catch(() => undefined); throw asTg(e); }
  const creds = { apiId, apiHash };
  // Telefone sem conta: o GramJS criaria uma conta nova. Nunca: recusa e para.
  const noSignUp = async (): Promise<[string, string?]> => { throw new TgError('SEM_CONTA'); };
  const driver: LoginDriver = {
    async phone(p) {
      await client.signInUser(creds, {
        phoneNumber: p.phone, phoneCode: () => p.code(), password: hint => p.password(hint), firstAndLastNames: noSignUp,
        onError: async e => p.onError(tgLabel(e)),
      }).catch(e => { throw asTg(e); });
      return String(client.session.save());
    },
    async qr(p) {
      await client.signInUserWithQrCode(creds, {
        qrCode: async ({ token, expires }) => p.qr(`tg://login?token=${Buffer.from(token).toString('base64url')}`, expires * 1000),
        password: hint => p.password(hint),
        onError: async e => p.onError(tgLabel(e)),
      }).catch(e => { throw asTg(e); });
      return String(client.session.save());
    },
    async close() { await client.destroy().catch(() => undefined); },
  };
  return driver;
};
