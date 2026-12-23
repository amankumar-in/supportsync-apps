// The adapter to the agency's own speech service, against a stand-in server: what is sent, what comes back, and
// what happens when the service is busy, down or not set up.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('self-hosted speech to text', () => {
  let server: Server;
  let speech: typeof import('../../src/modules/visits/speech.js');
  const seen: Array<{ url: string; auth: string | undefined; type: string | undefined; bytes: number }> = [];
  let mode: 'ok' | 'busy' | 'down' | 'quiet' = 'ok';

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (c: Buffer) => chunks.push(c));
      request.on('end', () => {
        seen.push({ url: request.url ?? '', auth: request.headers.authorization, type: request.headers['content-type'], bytes: Buffer.concat(chunks).length });
        if (request.headers.authorization !== 'Bearer zztest-speech-token-0123456789') { response.writeHead(401).end(); return; }
        if (mode === 'busy') { response.writeHead(429).end(); return; }
        if (mode === 'down') { response.writeHead(500).end(); return; }
        response.writeHead(200, { 'content-type': 'application/json' });
        if (request.url?.startsWith('/health')) { response.end(JSON.stringify({ ok: true, device: 'cuda', live_model: 'small', final_model: 'medium' })); return; }
        const text = mode === 'quiet' ? '' : 'Hello there.';
        response.end(JSON.stringify({ text, segments: text ? [{ start: 0.4, end: 1.2, text }, { start: 61.7, end: 63, text: 'Second line.' }] : [], language: 'en', seconds: 2, model: 'small', device: 'cuda', compute: 'int8_float16', waited_ms: 0, took_ms: 12 }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    Object.assign(process.env, { DATABASE_URL: 'postgres://localhost:5432/unused', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test',
      SPEECH_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, SPEECH_TOKEN: 'zztest-speech-token-0123456789' });
    speech = await import('../../src/modules/visits/speech.js');
  });
  afterAll(() => { server.close(); });

  it('sends one stretch of speech as raw sound and returns its words', async () => {
    const heard = await speech.transcribeLive(Buffer.alloc(32000), 'es');
    expect(heard).toMatchObject({ text: 'Hello there. Second line.'.split(' Second')[0], language: 'en' });
    const call = seen.at(-1)!;
    expect(call).toMatchObject({ auth: 'Bearer zztest-speech-token-0123456789', type: 'audio/l16;rate=16000', bytes: 32000 });
    expect(call.url).toContain('kind=live'); expect(call.url).toContain('language=es');
  });

  it('returns nothing for silence', async () => {
    mode = 'quiet';
    expect(await speech.transcribeLive(Buffer.alloc(32000), 'auto')).toBeNull();
    mode = 'ok';
  });

  it('turns a recording into timed lines with no speaker name', async () => {
    const lines = await speech.selfHosted.transcribe(Buffer.from('webm bytes'), 'audio/webm', 70);
    expect(lines).toEqual([{ at: 0, end: 1, speaker: '', language: 'en', text: 'Hello there.' }, { at: 62, end: 63, speaker: '', language: 'en', text: 'Second line.' }]);
    expect(seen.at(-1)!.url).toContain('kind=final');
    expect(seen.at(-1)!.type).toBe('audio/webm');
  });

  it('says busy when the service has no room, and fails plainly when it is down', async () => {
    mode = 'busy';
    await expect(speech.transcribeLive(Buffer.alloc(32000), 'auto')).rejects.toBeInstanceOf(speech.SpeechBusy);
    mode = 'down';
    await expect(speech.transcribeLive(Buffer.alloc(32000), 'auto')).rejects.toThrow(/answered 500/);
    expect(await speech.speechHealth()).toMatchObject({ configured: true, ok: false });
    mode = 'ok';
    expect(await speech.speechHealth()).toMatchObject({ configured: true, ok: true, detail: { final_model: 'medium' } });
  });

  it('is used only when the agency chose it; the simulator stays limited to test agencies', async () => {
    const settings = (await import('../../src/modules/visits/settings.js')).VISIT_DEFAULTS;
    const agency = { id: 'a', settings: {} } as never;
    expect(speech.speechAdapter(agency, { ...settings, speechToText: 'none' })).toBeNull();
    expect(speech.speechAdapter(agency, { ...settings, speechToText: 'self_hosted' })?.key).toBe('self_hosted');
    expect(speech.captionSource(agency, { ...settings, speechToText: 'self_hosted' })).toMatchObject({ test: false });
  });
});
