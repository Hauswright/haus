// The vault (owner, 2026-12-13): what always needs the person's own tap, however freely they let their AIs act.
// Five kinds of thing: security settings; permissions, keys and connections; money and spending; deleting data; and
// anything that reaches outside the work kept in Haus (other people, accounts, services, the system itself).
// Two checks decide whether a plan or a drafted task touches it:
//   - the AI says so itself (`vault: ['money']`): it knows what it means to do, and is asked to flag honestly
//   - Haus reads the words (the net below): a plan that names such a thing is held back whatever the AI flagged
// The net catches plain wording, not intent: it is a second look, and it errs towards asking. A plan worded around
// it is caught only by the AI's own flag. What it holds back just waits for the person, as every plan did before.
export const VAULT = ['security', 'permissions', 'money', 'delete', 'outside'] as const;
export type VaultCat = typeof VAULT[number];
export const VAULT_WORDS: Record<VaultCat, string> = {
  security: 'security settings', permissions: 'permissions, keys or connections', money: 'money or spending',
  delete: 'deleting data', outside: 'something outside Haus\'s own data' };

const NET: Record<VaultCat, RegExp> = {
  security: /\b(security|firewalls?|anti-?virus|defender|passwords?|passphrases?|passcodes?|2fa|mfa|two-factor|encrypt\w*|decrypt\w*|certificates?|sandbox\w*|kill switch|ai pause|control level|full freedom|vault|safe mode|uac|gatekeeper)\b/u,
  permissions: /\b(permissions?|privileges?|admin|administrators?|sudo|root access|access rights?|keys?|tokens?|secrets?|credentials?|log ?ins?|sign ?ins?|oauth|sso|connections?|reconnect\w*|revok\w*|invit\w*|chmod|chown|acl|grant\w*|share (it |this |them |that )?with)\b/u,
  money: /\b(pay|pays|paid|paying|payments?|purchas\w*|buy|buys|buying|bought|subscri\w*|renew\w*|billing|bills?|invoic\w*|credit cards?|debit|bank\w*|wire transfer|refund\w*|spend\w*|donat\w*|checkout|wallets?|crypto\w*|bitcoin|paypal|stripe|upgrade (the |my |your )?plan)\b|[$€£]\s?\d/u,
  delete: /\b(delet\w*|eras\w*|wipe|wipes|wiped|wiping|purg\w*|destroy\w*|truncat\w*|rm -rf?|rmdir|uninstall\w*|overwrit\w*|shred\w*|factory reset|format (the |a |my |your )?(disk|drive|volume)|drop (the |a )?(table|database|db)|reset (the |my |your )?(data|room|settings|database)|empty (the )?(trash|bin|recycle bin)|remov\w* [^.\n]{0,40}\b(data|files?|folders?|director\w+|records?|history|notes|messages|backups?|accounts?))\b/u,
  outside: /\b(e-?mails?|sms|text messages?|send\w* (it |this |them |that |a |an |the )?(to|out)|publish\w*|upload\w*|deploy\w*|git push|push to|pull requests?|install\w*|download\w*|registry|regedit|system32|program files|system settings|control panel|scheduled tasks?|cron\w*|browsers?|web ?sites?|https?|www|servers?|cloud|accounts?|sign ?up|other apps?|another app|third[- ]party|external\w*|outside|network\w*|wi-?fi|vpn|ssh|ftp|slack|discord|twitter|tweet\w*|facebook|instagram|linkedin|youtube|calendar invites?|contacts?|phone)\b/u,
};

/** Which parts of the vault these words touch: what the AI flagged itself, and what Haus's own reading finds.
 *  A flag that is not a list of the five names is refused (a string comes back). */
export function vaultCheck(texts: readonly string[], flagged?: unknown): { cats: VaultCat[]; flagged: VaultCat[]; found: VaultCat[] } | string {
  let said: VaultCat[] = [];
  if (flagged !== undefined && flagged !== null) {
    if (!Array.isArray(flagged) || flagged.length > VAULT.length || flagged.some(c => !VAULT.includes(c as VaultCat))) return `vault is a list of what the work touches, from: ${VAULT.join(', ')}`;
    said = [...new Set(flagged as VaultCat[])];
  }
  const t = texts.join('\n').normalize('NFKC').toLowerCase();
  const found = VAULT.filter(c => NET[c].test(t));
  return { cats: VAULT.filter(c => said.includes(c) || found.includes(c)), flagged: said, found };
}
export const vaultWords = (cats: readonly VaultCat[]) => cats.map(c => VAULT_WORDS[c]).join('; ');
