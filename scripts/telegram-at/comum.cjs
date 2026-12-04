// Frente AT — peças comuns dos scripts de teste do Telegram (fora do src/, não é código de produção).
// A biblioteca (GramJS, pacote npm "telegram") fica fora do iCloud: ~/.cache/atlas-telegram-at.
// A sessão fica só em <repositório principal>/dados.nosync/telegram-sessao.local.json (fora do Git e do iCloud).
// Nada aqui imprime a sessão, o api_hash, o telefone ou o código.
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execSync } = require('node:child_process');
const { createRequire } = require('node:module');

const LIB_DIR = path.join(os.homedir(), '.cache', 'atlas-telegram-at');

function lib() {
  const req = createRequire(path.join(LIB_DIR, 'x.js'));
  try {
    return { telegram: req('telegram'), sessions: req('telegram/sessions'), Logger: req('telegram/extensions/Logger') };
  } catch {
    console.error(`Biblioteca não instalada. Rode uma vez:\n  mkdir -p ${LIB_DIR} && cd ${LIB_DIR} && npm install telegram@2.26.22`);
    process.exit(1);
  }
}

function dadosDir() {
  const common = execSync('git rev-parse --path-format=absolute --git-common-dir', { cwd: __dirname }).toString().trim();
  const dir = path.join(path.dirname(common), 'dados.nosync');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
  return dir;
}

const SESSAO = () => path.join(dadosDir(), 'telegram-sessao.local.json');

function lerSessao() {
  const f = SESSAO();
  if (!fs.existsSync(f)) {
    console.error('Sem sessão. Rode antes, no seu terminal: node scripts/telegram-at/login.cjs');
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

function gravarSessao(obj) {
  const f = SESSAO();
  fs.writeFileSync(f, JSON.stringify(obj), { mode: 0o600 });
  fs.chmodSync(f, 0o600);
  return f;
}

// Cliente sem log da biblioteca (o log do GramJS pode mostrar DC/IP; nada de segredo, mas fica quieto).
function cliente({ apiId, apiHash, session }) {
  const { telegram, sessions, Logger } = lib();
  const logger = new Logger.Logger(Logger.LogLevel.NONE);
  return new telegram.TelegramClient(new sessions.StringSession(session || ''), Number(apiId), apiHash, {
    connectionRetries: 3,
    baseLogger: logger,
    deviceModel: 'Atlas teste AT',
    appVersion: '0.1',
  });
}

module.exports = { lib, lerSessao, gravarSessao, cliente, SESSAO };
