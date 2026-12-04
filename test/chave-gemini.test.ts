import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { encodeConfig, parseConfig } from '../src/userconfig.js';
import { scrubLog } from '../src/scrub.js';

/**
 * 04/12 (usuário pelo Safari): a chave nova do Google AI Studio não é mais só "AIza" + 35; a página recusava
 * ("não parece uma chave do Gemini") e o servidor daria 404 no link. Formatos aqui são de mentira, não chaves.
 */
const NOVA = 'AQ.' + 'Ab8RN6' + 'x'.repeat(47); // formato novo (mais longo, com ponto)
const ANTIGA = 'AIza' + 'A'.repeat(35);

describe('chave do Gemini', () => {
  it('aceita o formato antigo e o novo; recusa lixo', () => {
    for (const g of [ANTIGA, NOVA]) expect(parseConfig(encodeConfig({ gemini: g }))).toEqual({ gemini: g });
    for (const g of ['curta', 'com espaço ' + 'x'.repeat(30), 'x'.repeat(201), '"><script>' + 'x'.repeat(30)]) {
      expect(parseConfig(encodeConfig({ gemini: g }))).toBeUndefined();
    }
  });

  it('o log esconde a chave nova e o cabeçalho x-goog-api-key', () => {
    expect(scrubLog(`falhou ${NOVA} aqui`)).not.toContain(NOVA);
    expect(scrubLog(`x-goog-api-key: ${NOVA}`)).not.toContain(NOVA);
  });

  it('página: mesma regra do servidor e, com erro, a caixa do link some (não fica link velho sem chave)', () => {
    const html = readFileSync(new URL('../src/site/index.html', import.meta.url), 'utf8');
    expect(html).not.toContain('^AIza[A-Za-z0-9_-]{35}$');
    expect(html).toContain('^[A-Za-z0-9][A-Za-z0-9._-]{29,199}$');
    expect(html).toMatch(/function fail\([^)]*\)\s*\{[^}]*out\.hidden = true/);
  });
});
