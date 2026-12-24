// The virus check of every file that comes in: a ClamAV daemon on our own server, asked over its own protocol
// (clamd(8), INSTREAM: chunks with a 4-byte length in network order, closed by an empty chunk). Nothing leaves our network.
import { createReadStream } from 'node:fs';
import { createConnection } from 'node:net';
import { Readable } from 'node:stream';
import type { VirusScanner } from './storage.js';

const CHUNK = 64 * 1024; const WAIT = 60_000;
const place = (address: string) => { const u = new URL(address); return { host: u.hostname, port: Number(u.port) || 3310 }; };

/** One question to the daemon and its whole answer. It rejects when the daemon does not answer, so a file is never taken as checked. */
async function ask(address: string, command: string, body?: Readable, wait = WAIT): Promise<string> {
  const socket = createConnection(place(address)); socket.setTimeout(wait);
  const answer = new Promise<string>((resolve, reject) => {
    let text = ''; socket.on('data', (d: Buffer) => { text += d.toString('utf8'); if (text.includes('\0')) resolve(text); });
    socket.on('timeout', () => { reject(new Error('timeout')); socket.destroy(); }); socket.on('error', reject); socket.on('close', () => (text ? resolve(text) : reject(new Error('closed'))));
  });
  answer.catch(() => undefined);
  try {
    socket.write(`z${command}\0`);
    if (body) {
      const send = (async () => {
        for await (const part of body) {
          const data = part as Buffer;
          for (let i = 0; i < data.length; i += CHUNK) {
            if (socket.destroyed) return; const piece = data.subarray(i, i + CHUNK); const size = Buffer.alloc(4); size.writeUInt32BE(piece.length); socket.write(size);
            if (!socket.write(piece)) await Promise.race([new Promise((r) => socket.once('drain', r)), answer]);
          }
        }
        socket.write(Buffer.alloc(4));
      })();
      // The daemon may answer before the end: a file over its own size limit.
      await Promise.race([send, answer]);
    }
    return (await answer).replace(/\0/g, '').trim();
  } finally { body?.destroy(); socket.destroy(); }
}

const read = (reply: string) => {
  const found = /^stream: (.+) FOUND$/.exec(reply); if (found) return { clean: false, scanner: 'ClamAV', detail: found[1]! };
  if (reply === 'stream: OK') return { clean: true, scanner: 'ClamAV' };
  throw new Error(`The virus check answered: ${reply.slice(0, 200)}`);
};
export const clamav = (address: string): VirusScanner => ({
  name: 'ClamAV', connected: true,
  scan: async (filePath) => read(await ask(address, 'INSTREAM', createReadStream(filePath, { highWaterMark: CHUNK }))),
  scanBytes: async (data) => read(await ask(address, 'INSTREAM', Readable.from([data]))),
  answers: async () => (await ask(address, 'PING', undefined, 5000).catch(() => '')) === 'PONG',
});
