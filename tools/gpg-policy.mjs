// A release is built only when the signature on Node's SHASUMS256.txt could be checked (review round 10, L4).
// Before, a machine with no gpg built anyway and said so in one line of build output that nobody had to read.
// Now: no gpg (or gpgv) means the build fails. HAUS_ALLOW_NO_GPG=1 lets it through, and then the warning below goes
// into SHA256.txt, the file people read to check the download.
export const NO_GPG_ENV = 'HAUS_ALLOW_NO_GPG';
export const NO_GPG_WARNING = [
  '!!! WARNING !!! WARNING !!! WARNING !!!',
  'This build was made WITHOUT checking the gpg signature on Node.js\'s SHASUMS256.txt',
  `(no gpg on the build machine; ${NO_GPG_ENV}=1 was set). The node.exe inside Haus.exe was`,
  'matched against a checksum list whose origin was NOT verified. Do not give this build to anyone.',
].join('\r\n') + '\r\n';

/** `tool`: the gpg program found on this machine, or nothing. Returns the text SHA256.txt must carry ('' when the
 *  signature will be checked). Throws when there is no gpg and the build was not told to go on without it. */
export function gpgPolicy(tool, env = process.env) {
  if (tool) return '';
  if (env[NO_GPG_ENV] !== '1') throw new Error(`no gpg or gpgv on this machine: the signature on Node's SHASUMS256.txt can't be checked, so no release is built. Install gnupg. (To build anyway, for a test only, set ${NO_GPG_ENV}=1: the build is then marked as unchecked in SHA256.txt.)`);
  return NO_GPG_WARNING;
}
