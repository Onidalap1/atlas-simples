/** Aceita a URL completa do manifest, preservando configuração no caminho e query. */
export function normalizeAddonUrl(value: string): string | null {
  try {
    const url = new URL(value.trim().replace(/^stremio:\/\//i, 'https://'));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = path.endsWith('/manifest.json') ? path : path + '/manifest.json';
    return url.href;
  } catch { return null; }
}

export function addonResourceUrl(manifest: string, type: string, id: string): string {
  const url = new URL(manifest);
  url.pathname = url.pathname.replace(/\/manifest\.json$/, '') + `/stream/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
  return url.href;
}
