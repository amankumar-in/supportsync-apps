// Encrypted FTP (FTPS) to a payer's or plan's server, for those that offer it in place of SFTP. Port 990 speaks TLS from the first byte; every other port asks for it before
// the sign-in, and a server that refuses gets no password. A certificate from a public authority is enough. One that nobody vouches for, or that differs from the approved
// fingerprint, is shown to an administrator first (the same step as an SFTP server's key), before any password is sent.
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { Readable, Writable } from 'node:stream';
import type { ConnectionOptions, TLSSocket } from 'node:tls';
import { Client } from 'basic-ftp';
import { HostKeyError, plainFingerprint } from './connections.js';
import type { ConnectionSettings, Transfer } from './sftp.js';

const TIMEOUT = 15_000;
const known = (print: Buffer, expected: string) => print.toString('base64').replace(/=+$/, '') === expected || print.toString('hex') === expected.toLowerCase();

async function open(s: ConnectionSettings, tls: ConnectionOptions): Promise<Client> {
  const client = new Client(TIMEOUT); const options: ConnectionOptions = { host: s.host, ...(isIP(s.host) ? {} : { servername: s.host }), minVersion: 'TLSv1.2', ...tls };
  try { if (s.port === 990) await client.connectImplicitTLS(s.host, s.port, options); else { await client.connect(s.host, s.port); await client.useTLS(options); } return client; } catch (error) { client.close(); throw error; }
}
/** The certificate the server shows. Nothing is sent to it on this connection. */
async function shown(s: ConnectionSettings): Promise<{ raw: Buffer; print: Buffer; trusted: boolean }> {
  const client = await open(s, { rejectUnauthorized: false });
  try { const socket = client.ftp.socket as TLSSocket; const raw = socket.getPeerCertificate().raw; if (!raw) throw new Error('No certificate'); return { raw, print: createHash('sha256').update(raw).digest(), trusted: socket.authorized }; } finally { client.close(); }
}

export async function ftpsConnector(s: ConnectionSettings): Promise<Transfer> {
  const cert = await shown(s); const expected = s.hostFingerprint ? plainFingerprint(s.hostFingerprint) : null;
  if (expected ? !known(cert.print, expected) : !cert.trusted) throw new HostKeyError(`SHA256:${cert.print.toString('base64').replace(/=+$/, '')}`);
  // The second connection, and each one that carries a file, accepts this one certificate and no other.
  const same = (_host: string, peer: { raw: Buffer }) => (peer.raw.equals(cert.raw) ? undefined : new Error('The certificate changed'));
  const pem = `-----BEGIN CERTIFICATE-----\n${cert.raw.toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`;
  const client = await open(s, { rejectUnauthorized: true, checkServerIdentity: same, ...(cert.trusted ? {} : { ca: [pem], allowPartialTrustChain: true }) });
  try { await client.login(s.username, s.secret); await client.useDefaultSettings(); } catch (error) { client.close(); throw error; }
  const files = async (folder: string) => (await client.list(folder)).filter((f) => f.isFile);
  return {
    list: async (folder) => (await files(folder)).map((f) => ({ name: f.name, size: f.size, modifiedAt: f.modifiedAt?.getTime() ?? (Date.parse(f.rawModifiedAt) || 0) })),
    get: async (path) => { const parts: Buffer[] = []; await client.downloadTo(new Writable({ write(part: Buffer, _enc, done) { parts.push(part); done(); } }), path); return Buffer.concat(parts); },
    put: async (data, path) => { await client.uploadFrom(Readable.from([data]), path); },
    exists: async (path) => { const at = path.lastIndexOf('/'); return (await files(at < 0 ? '.' : path.slice(0, at) || '/')).some((f) => f.name === path.slice(at + 1)); },
    close: async () => { client.close(); },
  };
}
