/**
 * Frente AO (👤 01/12): cinto de segurança do log. Tudo que vai para o log passa por aqui e perde link com
 * config/chave, token do /play, api_key=, token=, cookie, Authorization e base64url longo no caminho.
 * O resto do código já loga só rótulos; isto cobre o dia em que alguém esquecer.
 */
const HIDDEN = '[oculto]';
const RULES: [RegExp, string | ((m: string, ...g: string[]) => string)][] = [
  // cabeçalhos: valor até o fim da linha
  [/\b(authorization|proxy-authorization|cookie|set-cookie|x-goog-api-key)(\s*[:=]\s*)[^\r\n]*/gi, (_m, k: string, sep: string) => `${k}${sep}${HIDDEN}`],
  // parâmetros de URL/texto
  [/\b(api[_-]?key|apikey|token|access[_-]?token|secret|password|passwd|key)(=)[^&\s"'#]+/gi, (_m, k: string, eq: string) => `${k}${eq}${HIDDEN}`],
  // chave de API do Google (Gemini, frente AS), em qualquer lugar da linha
  [/AIza[A-Za-z0-9_-]{35}/g, HIDDEN],
  // formato novo do AI Studio ("AQ.…")
  [/\bAQ\.[A-Za-z0-9._-]{20,}/g, HIDDEN],
  // /play/<token> (corpo.assinatura em base64url)
  [/\/play\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, `/play/${HIDDEN}`],
  // segmento de caminho que parece config/chave: eyJ… ou qualquer base64url com 24+ caracteres
  [/(?<=\/)(?:eyJ[A-Za-z0-9_=-]*|[A-Za-z0-9_-]{24,}={0,2})(?=\/|\?|#|\s|$)/g, HIDDEN],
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
    console[m] = (...args: unknown[]) => orig(...args.map(a => (typeof a === 'string' ? scrubLog(a) : a)));
  }
}
