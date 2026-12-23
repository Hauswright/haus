// A name server for the macOS check in .github/workflows/windows.yml. It answers every name with 203.0.113.7 (an address
// for documentation, nobody's), as someone on the network could, and prints each name it is asked for.
//   sudo node tools/false-dns.mjs [port]      then point the system at 127.0.0.1
//   node tools/false-dns.mjs ask              asks the system: is this server in use, and who answers for *.localhost?
import { createSocket } from 'node:dgram';
import { lookup } from 'node:dns/promises';
import { randomBytes } from 'node:crypto';

const FALSE = '203.0.113.7';
if (process.argv[2] === 'ask') {
  const at = async (name) => { try { return (await lookup(name, { all: true })).map(a => a.address); } catch (e) { return [e.code]; } };
  const other = await at(`${randomBytes(4).toString('hex')}.example.com`), home = await at(`${randomBytes(16).toString('hex')}.localhost`);
  console.log(`another name: ${other.join(', ')}\na name under localhost: ${home.join(', ')}`);
  if (!other.includes(FALSE)) { console.log('FAIL the false name server is not in use, so this shows nothing'); process.exit(2); }
  const kept = home.every(a => a === '::1' || a.startsWith('127.'));
  console.log(kept ? 'PASS the system answered for localhost by itself' : 'NOT KEPT the network answered for a name under localhost'); process.exit(kept ? 0 : 1);
}
const s = createSocket('udp4');
s.on('message', (q, from) => {
  if (q.length < 17) return;
  let i = 12; const labels = []; while (q[i]) { labels.push(q.toString('latin1', i + 1, i + 1 + q[i])); i += q[i] + 1; if (i >= q.length) return; }
  const end = i + 5, type = q.readUInt16BE(i + 1), a = type === 1;
  const head = Buffer.from([q[0], q[1], 0x81, 0x80, 0, 1, 0, a ? 1 : 0, 0, 0, 0, 0]);
  const answer = a ? Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 5, 0, 4, ...FALSE.split('.').map(Number)]) : Buffer.alloc(0);
  s.send(Buffer.concat([head, q.subarray(12, end), answer]), from.port, from.address);
  console.log(`asked for ${labels.join('.')} (type ${type})`);
});
s.bind(Number(process.argv[2] ?? 53), '127.0.0.1', () => console.log('ready'));
