// Frente AT — login do Telegram, rodado PELO USUÁRIO no terminal dele (o agente nunca digita nada aqui).
// Pede api_id e api_hash (my.telegram.org → API development tools), telefone, código e, se houver, a senha 2FA.
// Grava só em dados.nosync/telegram-sessao.local.json (permissão 600). Não imprime nenhum desses valores.
// Uso: node scripts/telegram-at/login.cjs
'use strict';
const readline = require('node:readline');
const { cliente, gravarSessao } = require('./comum.cjs');

function perguntar(texto, oculto = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (oculto) rl._writeToOutput = (s) => { if (s.startsWith(texto)) rl.output.write(texto); };
    rl.question(texto, (r) => { rl.close(); if (oculto) process.stdout.write('\n'); resolve(r.trim()); });
  });
}

(async () => {
  console.log('Login do Telegram para o teste da frente AT (só leitura). Nada do que você digitar aparece em log.');
  const apiId = await perguntar('api_id: ');
  const apiHash = await perguntar('api_hash: ', true);
  const tg = cliente({ apiId, apiHash, session: '' });
  await tg.start({
    phoneNumber: () => perguntar('Telefone (+55...): ', true),
    phoneCode: () => perguntar('Código que chegou no Telegram: ', true),
    password: () => perguntar('Senha 2FA (se não tiver, Enter): ', true),
    onError: (e) => { console.error('Erro no login:', e?.errorMessage || e?.message || 'desconhecido'); },
  });
  const me = await tg.getMe();
  const f = gravarSessao({ apiId, apiHash, session: tg.session.save() });
  console.log(`OK: sessão gravada em ${f} (conta ${me.premium ? 'Premium' : 'comum'}).`);
  console.log('Para encerrar essa sessão depois: Telegram → Configurações → Dispositivos → "Atlas teste AT" → Encerrar.');
  await tg.disconnect();
  process.exit(0);
})().catch((e) => { console.error('Falhou:', e?.errorMessage || e?.message || 'erro'); process.exit(1); });
