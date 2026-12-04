import { inspect } from 'node:util';
/**
 * Frente AO (👤 01/12): cinto de segurança do log. Tudo que vai para o log passa por aqui e perde link com
 * config/chave, token do /play, api_key=, token=, cookie, Authorization e base64url longo no caminho.
 * Frente AW: também a sessão do Telegram (base64 longo em qualquer lugar), api_hash (32 hex) e telefone.
 * O resto do código já loga só rótulos; isto cobre o dia em que alguém esquecer.
 */
const HIDDEN = '[oculto]';
const RULES: [RegExp, string | ((m: string, ...g: string[]) => string)][] = [
  // Frente AW: sessão do Telegram (StringSession ~370, base64 com + e /) ou blob cifrado: base64 longo em qualquer
  // lugar. PRIMEIRO: as regras de caminho, hex e telefone cortariam a sessão (ela tem "/" e "+") em pedaços curtos
  // que esta já não pegaria (revisão AW2: 35% das sessões aleatórias deixavam trecho visível). Não começa num "/" nem
  // emenda com o que vem antes: um caminho ("/eyJ…/stream/…") fica para a regra de caminho abaixo.
  [/(?<![A-Za-z0-9+/_-])[A-Za-z0-9+_-][A-Za-z0-9+/_-]{79,}={0,2}/g, HIDDEN],
  // cabeçalhos: valor até o fim da linha
  [/\b(authorization|proxy-authorization|cookie|set-cookie|x-goog-api-key)(\s*[:=]\s*)[^\r\n]*/gi, (_m, k: string, sep: string) => `${k}${sep}${HIDDEN}`],
  // parâmetros de URL/texto
  [/\b(api[_-]?key|apikey|token|access[_-]?token|secret|password|passwd|key|api[_-]?hash|session|phone|code|tg)(=)[^&\s"'#]+/gi, (_m, k: string, eq: string) => `${k}${eq}${HIDDEN}`],
  // Frente AW: campos de JSON com segredo (login do Telegram, config)
  [/("(?:session|apiHash|api_hash|password|phone|code|tg|torbox|gemini|apiId|api_id)"\s*:\s*)("[^"]*"|\d+)/gi, (_m, k: string) => `${k}"${HIDDEN}"`],
  // api_hash do Telegram (32 hex) e telefone internacional
  [/\b[a-f0-9]{32}\b/gi, HIDDEN],
  [/\+\d{8,15}\b/g, HIDDEN],
  // chave de API do Google (Gemini, frente AS), em qualquer lugar da linha
  [/AIza[A-Za-z0-9_-]{35}/g, HIDDEN],
  // formato novo do AI Studio ("AQ.…")
  [/\bAQ\.[A-Za-z0-9._-]{20,}/g, HIDDEN],
  // /play/<token> (corpo.assinatura em base64url)
  [/\/play\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, `/play/${HIDDEN}`],
  // segmento de caminho que parece config/chave: eyJ… ou qualquer base64url com 24+ caracteres
  [/(?<=\/)(?:eyJ[A-Za-z0-9_=-]*|[A-Za-z0-9_-]{24,}={0,2})(?=\/|\?|#|\s|$)/g, HIDDEN],
  // Rede de segurança: base64 longo que sobrou em qualquer lugar.
  [/[A-Za-z0-9+/_-]{80,}={0,2}/g, HIDDEN],
];
export function scrubLog(line: string): string {
  let out = line;
  for (const [re, to] of RULES) out = out.replace(re, to as string);
  return out;
}

/** Liga o filtro em console.log/warn/error: todo texto que sai do processo passa por `scrubLog`. */
export function installLogScrub(): void {
  for (const m of ['log', 'info', 'warn', 'error'] as const) {
    const orig = console[m].bind(console);
    // Objeto e erro também (o GramJS faz `console.error(new CastError(..., valor))`): vira texto e passa pelo filtro (revisão AW, item 9).
    console[m] = (...args: unknown[]) => orig(...args.map(a => (typeof a === 'string' ? scrubLog(a) : a !== null && typeof a === 'object' ? scrubLog(inspect(a, { depth: 4 })) : a)));
  }
}
