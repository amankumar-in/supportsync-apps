// The speech service collecting its work from the app (used when the app cannot reach the machine with the GPU).
import { beforeAll, describe, expect, it } from 'vitest';

describe('speech work collected by the service', () => {
  let speech: typeof import('../../src/modules/visits/speech.js');
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: 'postgres://localhost:5432/unused', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', SPEECH_TOKEN: 'zztest-speech-token-0123456789' });
    delete process.env.SPEECH_URL;
    speech = await import('../../src/modules/visits/speech.js');
  });

  it('is not connected until the service has asked for work', async () => {
    expect(speech.selfHostedConfigured()).toBe(true);
    expect(await speech.speechHealth()).toMatchObject({ configured: true, ok: false });
    await expect(speech.transcribeLive(Buffer.alloc(32000), 'auto')).rejects.toThrow(/not connected/);
  });

  it('hands a waiting collector the sound at once and returns the words it posts back', async () => {
    const asking = speech.nextJob(['live'], { gpu: { name: 'Test GPU' } }, 2000);
    expect(await speech.speechHealth()).toMatchObject({ ok: true, detail: { gpu: { name: 'Test GPU' } } });
    const answer = speech.transcribeLive(Buffer.alloc(32000, 1), 'es');
    const job = (await asking)!;
    expect(job).toMatchObject({ kind: 'live', language: 'es', mime: 'audio/l16;rate=16000' });
    expect(job.audio.length).toBe(32000);
    expect(speech.finishJob(job.id, { text: ' Hola. ', language: 'es', took_ms: 40 })).toBe(true);
    expect(await answer).toEqual({ text: 'Hola.', language: 'es', tookMs: 40 });
    expect(speech.finishJob(job.id, { text: 'again' })).toBe(false);
  });

  it('gives live captions before a post-call transcript, and never gives live-only collectors a transcript', async () => {
    void speech.nextJob([], {}, 10); await new Promise((r) => setTimeout(r, 30)); // the service is known
    const final = speech.selfHosted.transcribe(Buffer.from('recording'), 'audio/webm', 60);
    const live = speech.transcribeLive(Buffer.alloc(32000), 'auto');
    const first = (await speech.nextJob(['live', 'final'], {}, 500))!;
    expect(first.kind).toBe('live');
    expect(await speech.nextJob(['live'], {}, 50)).toBeNull();
    speech.finishJob(first.id, { text: 'Hi.' });
    const second = (await speech.nextJob(['live', 'final'], {}, 500))!;
    expect(second).toMatchObject({ kind: 'final', mime: 'audio/webm' });
    speech.finishJob(second.id, { segments: [{ start: 2.2, end: 3, text: 'Line.' }], text: 'Line.' });
    expect((await live)?.text).toBe('Hi.');
    expect(await final).toMatchObject([{ at: 2, end: 3, speaker: '', text: 'Line.' }]);
  });

  it('gives the work again when the collector never received it, and skips a collector whose connection dropped', async () => {
    void speech.nextJob([], {}, 10); await new Promise((r) => setTimeout(r, 30));
    // A collector is waiting, but its connection is gone: the work must not be handed to it.
    let dropped = false;
    const dead = speech.nextJob(['live'], {}, 2000, () => dropped);
    dropped = true;
    const live = speech.transcribeLive(Buffer.alloc(32000), 'auto');
    expect(await dead).toBeNull();
    const first = (await speech.nextJob(['live'], {}, 500))!;
    // The same collector asks again without having answered: it never got the work, so it gets it again.
    const again = (await speech.nextJob(['live'], {}, 500))!;
    expect(again.id).toBe(first.id);
    speech.finishJob(again.id, { text: 'Recovered.' });
    expect((await live)?.text).toBe('Recovered.');
  });

  it('passes on a failure the service reports', async () => {
    void speech.nextJob([], {}, 10); await new Promise((r) => setTimeout(r, 30));
    const live = speech.transcribeLive(Buffer.alloc(32000), 'auto');
    const job = (await speech.nextJob(['live'], {}, 500))!;
    speech.finishJob(job.id, { error: 'busy' });
    await expect(live).rejects.toBeInstanceOf(speech.SpeechBusy);
  });
});
