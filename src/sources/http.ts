/** GET com prazo próprio e limite de tamanho; nada de DNS especial nem navegador. */
export async function getText(url: string, signal: AbortSignal, accept = '*/*', maxBytes = 3_000_000): Promise<string> {
  const res = await fetch(url, { signal, headers: { Accept: accept, 'User-Agent': 'AtlasSimples/0.1' } });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
  const text = await res.text();
  if (text.length > maxBytes) throw new Error('Resposta grande demais');
  return text;
}
