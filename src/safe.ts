// Safe rendering of any message text (T2, review fix 3). Output is plain escaped text: no HTML, no script, no images,
// no auto-loaded previews. Links are kept as text that shows their real host, and are never fetched by the client.
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(s: string): string { return s.replace(/[&<>"']/g, c => ESC[c]); }

// Direction controls, tag characters ("ASCII smuggling": invisible to people, read by AIs), private-use and filler
// characters can reverse, hide or smuggle text. Outside links, they become a visible marker, except the joiner and
// emoji selector inside an emoji sequence (so emoji still show). Inside links, every one becomes a marker.
const HIDDEN = /[\p{Cf}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u115F\u1160\u3164\uFFA0]/u;
// Whole emoji (the Unicode "recommended for general interchange" set) are kept as they are; a joiner or selector
// anywhere else is marked. Built at run time because the `v` flag is newer than the compile target.
const RGI = new RegExp('\\p{RGI_Emoji}', 'gv');
const mark = (c: string) => `[U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`;
const markAll = (s: string) => Array.from(s).map(c => (HIDDEN.test(c) ? mark(c) : c)).join('');
export function visible(s: string, strict = false): string {
  if (strict) return markAll(s);
  let out = '', last = 0;
  for (const m of s.matchAll(RGI)) {
    { out += markAll(s.slice(last, m.index)) + m[0]; last = m.index! + m[0].length; }
  }
  return out + markAll(s.slice(last));
}

export interface Piece { kind: 'text' | 'link'; text: string; host?: string }

// Splits text into plain pieces and links. A link carries its host so the UI shows where it really goes.
export function pieces(input: string): Piece[] {
  const s = visible(String(input));
  const out: Piece[] = [];
  const re = /\bhttps?:\/\/[^\s<>"']+/gi;
  let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ kind: 'text', text: s.slice(last, m.index) });
    const linkText = visible(m[0], true); // a link is shown with every hidden character marked
    let host = '';
    // URL() turns look-alike unicode hosts into punycode (xn--...), so the label shows what the address really is.
    try { host = new URL(m[0]).host; } catch { host = ''; }
    if (/\[U\+[0-9A-F]+\]/.test(linkText)) host = host ? `${host}, hidden characters` : '';
    out.push(host ? { kind: 'link', text: linkText, host } : { kind: 'text', text: linkText });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ kind: 'text', text: s.slice(last) });
  return out;
}

// Markdown image syntax is shown as text, never loaded: an image URL can carry stolen data out (EchoLeak pattern).
export function render(s: string): string {
  return pieces(s).map(p => p.kind === 'link'
    ? `<span class="link" data-host="${escapeHtml(p.host!)}"><bdi>${escapeHtml(p.text)}</bdi> <em><bdi>(${escapeHtml(p.host!)})</bdi></em></span>`
    : escapeHtml(p.text)).join('');
}

// The page's content-security policy: nothing loads from anywhere but the app itself.
export const CSP = "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'";
