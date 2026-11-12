export function normalizeHash(value: string): string | undefined {
  const v = value.trim();
  if (/^[a-f\d]{40}$/i.test(v)) return v.toLowerCase();
  if (/^[a-z2-7]{32}$/i.test(v)) { // base32 -> hex
    const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
    let bits = '';
    for (const c of v.toLowerCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
    let hex = '';
    for (let i = 0; i < 160; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    return hex;
  }
  return undefined;
}

export function buildMagnet(hash: string, title: string): string {
  return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`;
}
