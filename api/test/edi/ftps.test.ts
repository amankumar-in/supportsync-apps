// Encrypted FTP: files go both ways over TLS, a certificate nobody vouches for is shown before the password is used, another certificate than the approved one stops everything,
// and a server without encryption gets no password. The server is a small one of our own, with a certificate made here.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import net, { type AddressInfo } from 'node:net';
import tls from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConnectionSettings } from '../../src/modules/exchange/sftp.js';

const der = (tag: number, ...parts: Buffer[]) => { const body = Buffer.concat(parts); const n = body.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]); };
const oid = (hex: string) => der(6, Buffer.from(hex, 'hex'));
/** A self-signed certificate for a made-up plan. */
function certificate(name: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }); const alg = der(0x30, oid('2a8648ce3d040302')); const who = der(0x30, der(0x31, der(0x30, oid('550403'), der(0x0c, Buffer.from(name)))));
  const body = der(0x30, der(0xa0, der(2, Buffer.from([2]))), der(2, Buffer.from([name.length])), alg, who, der(0x30, der(0x17, Buffer.from('200101000000Z')), der(0x17, Buffer.from('490101000000Z'))), who, publicKey.export({ type: 'spki', format: 'der' }));
  const raw = der(0x30, body, alg, der(3, Buffer.from([0]), sign('sha256', body, privateKey)));
  return { cert: `-----BEGIN CERTIFICATE-----\n${raw.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, print: `SHA256:${createHash('sha256').update(raw).digest('base64').replace(/=+$/, '')}` };
}

describe('Encrypted FTP', () => {
  const files = new Map<string, Buffer>(); const passwords: string[] = []; let own = certificate('ZZTEST plan'); let encrypts = true; let server: net.Server; let port = 0; let connect: typeof import('../../src/modules/exchange/ftps.js').ftpsConnector;
  const start = (plain: net.Socket) => {
    let data: Promise<net.Socket> | null = null; const speak = (socket: net.Socket) => {
      const say = (line: string) => socket.write(`${line}\r\n`); socket.on('error', () => undefined);
      const send = async (run: (s: tls.TLSSocket) => Promise<void>) => { const raw = await data!; say('150 Ready'); const s = new tls.TLSSocket(raw, { isServer: true, ...own }); s.on('error', () => undefined); await run(s); say('226 Done'); };
      socket.on('data', (chunk) => { for (const line of chunk.toString().split('\r\n').filter(Boolean)) { const [cmd, ...rest] = line.split(' '); const arg = rest.join(' ');
        if (cmd === 'AUTH') { if (!encrypts) { say('502 AUTH not supported'); continue; } say('234 Go on'); socket.removeAllListeners('data'); speak(new tls.TLSSocket(socket, { isServer: true, ...own })); return; }
        if (cmd === 'USER') say('331 Password'); else if (cmd === 'PASS') { passwords.push(arg); say(arg === 'right' ? '230 In' : '530 Not logged in'); }
        else if (cmd === 'EPSV') { const d = net.createServer(); data = new Promise((ok) => d.once('connection', (s) => { d.close(); ok(s); })); d.listen(0, '127.0.0.1', () => say(`229 Extended (|||${(d.address() as AddressInfo).port}|)`)); }
        else if (cmd === 'LIST') void send(async (s) => { s.end([...files].map(([n, b]) => `-rw-r--r-- 1 zz zz ${b.length} Dec 24 10:00 ${n.split('/').pop()}\r\n`).join('')); await new Promise((ok) => s.once('close', ok)); });
        else if (cmd === 'RETR') void send(async (s) => { s.end(files.get(arg)!); await new Promise((ok) => s.once('close', ok)); });
        else if (cmd === 'STOR') void send(async (s) => { const parts: Buffer[] = []; s.on('data', (b) => parts.push(Buffer.from(b))); await new Promise((ok) => s.once('close', ok)); files.set(arg, Buffer.concat(parts)); });
        else if (cmd === 'QUIT') { say('221 Bye'); } else if (cmd === 'FEAT') say('211 End'); else say('200 OK'); } });
    }; plain.write('220 ZZTEST\r\n'); speak(plain);
  };
  const settings = (more: Partial<ConnectionSettings> = {}): ConnectionSettings => ({ ftps: true, host: '127.0.0.1', port, username: 'zzagency', auth: 'password', secret: 'right', hostFingerprint: own.print, ...more });
  beforeAll(async () => { connect = (await import('../../src/modules/exchange/ftps.js')).ftpsConnector; server = net.createServer(start); await new Promise<void>((ok) => { server.listen(0, '127.0.0.1', ok); }); port = (server.address() as AddressInfo).port; });
  afterAll(() => { server.close(); });

  it('places a file, sees it whole and reads one back', async () => {
    const t = await connect(settings()); const words = Buffer.from('ISA*00*ZZTEST~'); await t.put(words, '/in/claims.x12'); expect(files.get('/in/claims.x12')!.equals(words)).toBe(true);
    expect(await t.list('/in')).toMatchObject([{ name: 'claims.x12', size: words.length }]); expect(await t.exists('/in/claims.x12')).toBe(true); expect(await t.exists('/in/other.x12')).toBe(false); expect(Buffer.from(await t.get('/in/claims.x12')).equals(words)).toBe(true); await t.close();
  });
  it('uses the password only with the approved certificate', async () => {
    passwords.length = 0; await expect(connect(settings({ hostFingerprint: null }))).rejects.toMatchObject({ offered: own.print }); const before = own; own = certificate('Someone else'); await expect(connect(settings({ hostFingerprint: before.print }))).rejects.toMatchObject({ offered: own.print });
    own = before; encrypts = false; await expect(connect(settings())).rejects.toThrow(); encrypts = true; expect(passwords).toEqual([]);
    await expect(connect(settings({ secret: 'wrong' }))).rejects.toThrow(/Not logged in/);
  });
});
