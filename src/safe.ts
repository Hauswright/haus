// Safe rendering of any message text (T2, review fix 3). Output is plain escaped text: no HTML, no script, no images,
// no auto-loaded previews. Links are kept as text that shows their real host, and are never fetched by the client.
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(s: string): string { return s.replace(/[&<>"']/g, c => ESC[c]); }

export interface Piece { kind: 'text' | 'link'; text: string; host?: string }

// Splits text into plain pieces and links. A link carries its host so the UI shows where it really goes.
export function pieces(s: string): Piece[] {
  const out: Piece[] = [];
  const re = /\bhttps?:\/\/[^\s<>"']+/gi;
  let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ kind: 'text', text: s.slice(last, m.index) });
    let host = '';
    try { host = new URL(m[0]).host; } catch { host = ''; }
    out.push(host ? { kind: 'link', text: m[0], host } : { kind: 'text', text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ kind: 'text', text: s.slice(last) });
  return out;
}

// Markdown image syntax is shown as text, never loaded: an image URL can carry stolen data out (EchoLeak pattern).
export function render(s: string): string {
  return pieces(s).map(p => p.kind === 'link'
    ? `<span class="link" data-host="${escapeHtml(p.host!)}">${escapeHtml(p.text)} <em>(${escapeHtml(p.host!)})</em></span>`
    : escapeHtml(p.text)).join('');
}

// The page's content-security policy: nothing loads from anywhere but the app itself.
export const CSP = "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'";
