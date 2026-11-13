// Imprime os endereços completos do addon (com a chave de acesso) para instalar no Nuvio.
// Uso: npm run endereco  (PORT=7107 npm run endereco para outra porta)
// O link com a chave é só para o SEU terminal: não cole em log, chat público nem Git.
import { networkInterfaces } from 'node:os';
import { lanAddresses, loadAccessKey, manifestLinks } from '../src/access.js';

const port = Number(process.env.PORT ?? 7100);
const key = loadAccessKey(process.env.ATLAS_ACCESS_FILE ?? 'atlas-acesso.local.json');
const [local, ...lan] = manifestLinks(key, port, lanAddresses(networkInterfaces()));
console.log(`Neste Mac:          ${local}`);
for (const l of lan) console.log(`Outros aparelhos:   ${l}`);
console.log(`Painel de teste:    ${local!.replace('/manifest.json', '/painel')}`);
