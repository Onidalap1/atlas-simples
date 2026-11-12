import { readFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const identity = { id: 'local.atlas-stream', name: 'Atlas Stream', version: String(pkg.version), defaultPort: 7001 };
