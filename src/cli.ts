import { createApp } from './server.js';
import { createSearch } from './search.js';
import { knaben } from './sources/knaben.js';
import { apibay } from './sources/apibay.js';
import { nyaa } from './sources/nyaa.js';
import { comando } from './sources/comando.js';

const port = Number(process.env.PORT ?? 7100);
const search = createSearch({ sources: [comando, knaben, apibay, nyaa] });
createApp({ search, onLog: line => console.log(new Date().toISOString().slice(11, 19), line) })
  .listen(port, () => console.log(`Atlas Simples em http://127.0.0.1:${port}/manifest.json`));
