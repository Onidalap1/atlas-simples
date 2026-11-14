// Imprime os endereços completos do addon (com a chave de acesso) para instalar no Nuvio.
// Uso: npm run endereco  (PORT=7107 npm run endereco para outra porta)
// O link com a chave é só para o SEU terminal: não cole em log, chat público nem Git.
import { networkInterfaces } from 'node:os';
import { serverConfig } from '../src/config.js';
import { lanAddresses, loadAccessKey, manifestLinks } from '../src/access.js';

const config = serverConfig(process.env);
const port = config.port;
const key = config.accessKey ?? loadAccessKey(config.accessFile);
// No servidor (ATLAS_PUBLIC_URL), o endereço certo é o público, com https.
if (config.publicUrl) { console.log(`Endereço público:   ${config.publicUrl}/${key}/manifest.json`); process.exit(0); }
const [local, ...lan] = manifestLinks(key, port, lanAddresses(networkInterfaces()));
console.log(`Neste Mac:          ${local}`);
for (const l of lan) console.log(`Outros aparelhos:   ${l}`);
console.log(`Painel de teste:    ${local!.replace('/manifest.json', '/painel')}`);
