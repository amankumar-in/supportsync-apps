// ClamAV, the free virus scanner, run beside this server by the host. The file goes to it as it is received, over the
// scanner's own protocol (INSTREAM), and is kept only when the answer is "OK". Set CLAMAV_HOST and CLAMAV_PORT.
import { createReadStream } from 'node:fs';
import { connect } from 'node:net';
import { env } from '../../env.js';
import type { ScanResult, VirusScanner } from './storage.js';

const WAIT_MS = 120_000;

/** One question to the scanner: a command, optionally followed by a file, and its answer. */
function ask(host: string, port: number, command: string, filePath?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    const parts: Buffer[] = [];
    const fail = (error: Error) => { socket.destroy(); reject(error); };
    socket.setTimeout(WAIT_MS, () => fail(new Error('The virus scanner did not answer in time.')));
    socket.on('error', fail);
    socket.on('data', (d: Buffer) => parts.push(d));
    socket.on('close', () => { const said = Buffer.concat(parts).toString('utf8').replace(/\0/g, '').trim(); if (said) resolve(said); else reject(new Error('The virus scanner closed the connection without an answer.')); });
    socket.on('connect', () => {
      socket.write(`z${command}\0`);
      if (!filePath) return;
      const length = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
      void (async () => {
        for await (const chunk of createReadStream(filePath, { highWaterMark: 64 * 1024 })) {
          if (socket.destroyed) return;
          socket.write(length((chunk as Buffer).length));
          if (!socket.write(chunk as Buffer)) await new Promise<void>((next) => { const go = () => { socket.off('drain', go); socket.off('close', go); next(); }; socket.on('drain', go); socket.on('close', go); });
        }
        if (!socket.destroyed) socket.write(length(0));
      })().catch(fail);
    });
  });
}

/** What the scanner's answer means. Anything that is neither "OK" nor "FOUND" is no answer, and the file is not kept. */
export function readAnswer(said: string): ScanResult {
  const found = /^stream: (.+) FOUND$/m.exec(said)?.[1];
  if (found) return { clean: false, scanner: 'ClamAV', detail: found };
  if (/^stream: OK$/m.test(said)) return { clean: true, scanner: 'ClamAV' };
  throw new Error(`The virus scanner answered: ${said.slice(0, 200)}`);
}

export const clamav = (host: string, port: number): VirusScanner => ({ name: 'ClamAV', connected: true, scan: async (filePath) => readAnswer(await ask(host, port, 'INSTREAM', filePath)) });
/** Whether the scanner of this server answers now. */
export const clamavAnswers = (): Promise<boolean> => (env.CLAMAV_HOST ? ask(env.CLAMAV_HOST, env.CLAMAV_PORT, 'PING').then((said) => said === 'PONG', () => false) : Promise.resolve(false));
