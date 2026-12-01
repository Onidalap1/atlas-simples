// Imprime os endereços da página do addon (/), onde cada pessoa monta o próprio link com a chave do TorBox.
// Uso: npm run endereco  (PORT=7107 npm run endereco para outra porta)
// Frente AL/AM (👤 01/12): o link é aberto; a chave de acesso só existe se ATLAS_ACCESS_KEY vier no ambiente
// (aí o endereço a leva: não cole em log, chat público nem Git).
import { networkInterfaces } from 'node:os';
import { serverConfig } from '../src/config.js';
import { lanAddresses } from '../src/access.js';

const config = serverConfig(process.env);
const prefix = config.accessKey ? `/${config.accessKey}` : '';
if (config.publicUrl) {
  console.log(`Página (monta o link): ${config.publicUrl}/`);
  console.log(`Sem TorBox:            ${config.publicUrl}${prefix}/manifest.json`);
  process.exit(0);
}
for (const h of ['127.0.0.1', ...lanAddresses(networkInterfaces())]) {
  console.log(`${h === '127.0.0.1' ? 'Neste Mac:       ' : 'Outros aparelhos:'} http://${h}:${config.port}/  (página; sem TorBox: ${prefix}/manifest.json)`);
}
