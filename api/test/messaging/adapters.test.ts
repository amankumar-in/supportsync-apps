// Carriers: signature checks and the simulator. No real service is contacted.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://localhost:5432/unused';
process.env.BETTER_AUTH_SECRET ??= 'test-secret-test-secret-test-secret-1234';
process.env.BETTER_AUTH_URL ??= 'http://localhost:3100';
const adapters = await import('../../src/modules/messaging/adapters.js');
const { vapidAuthorization } = await import('../../src/modules/messaging/notify.js');

describe('Twilio webhook signature', () => {
  const token = 'fictional-auth-token';
  const url = 'https://api.example.test/api/messaging/webhooks/twilio/inbound';
  const params = { To: '+18055550100', From: '+18055550142', Body: 'STOP', MessageSid: 'SM123' };
  it('matches the documented algorithm: URL plus sorted fields, HMAC-SHA1, base64', () => {
    const expected = createHmac('sha1', token).update(`${url}Body${params.Body}From${params.From}MessageSid${params.MessageSid}To${params.To}`).digest('base64');
    expect(adapters.twilioSignature(token, url, params)).toBe(expected);
    expect(adapters.validTwilioSignature(token, expected, url, params)).toBe(true);
  });
  it('rejects a changed body, a wrong token and a missing signature', () => {
    const good = adapters.twilioSignature(token, url, params);
    expect(adapters.validTwilioSignature(token, good, url, { ...params, Body: 'START' })).toBe(false);
    expect(adapters.validTwilioSignature('other', good, url, params)).toBe(false);
    expect(adapters.validTwilioSignature(token, '', url, params)).toBe(false);
    expect(adapters.validTwilioSignature(null, good, url, params)).toBe(false);
  });
});

describe('Resend (Svix) webhook signature', () => {
  const secret = `whsec_${Buffer.from('fictional-secret-key').toString('base64')}`;
  const body = '{"type":"email.received"}';
  const nowMs = 1_800_000_000_000;
  const ts = String(nowMs / 1000);
  const sig = `v1,${adapters.svixSignature(secret, 'msg_1', ts, body)}`;
  it('accepts a good signature, also among several', () => {
    expect(adapters.validSvixSignature(secret, { id: 'msg_1', timestamp: ts, signature: sig }, body, nowMs)).toBe(true);
    expect(adapters.validSvixSignature(secret, { id: 'msg_1', timestamp: ts, signature: `v1,AAAA ${sig}` }, body, nowMs)).toBe(true);
  });
  it('rejects a changed body, an old timestamp and a missing secret', () => {
    expect(adapters.validSvixSignature(secret, { id: 'msg_1', timestamp: ts, signature: sig }, `${body} `, nowMs)).toBe(false);
    expect(adapters.validSvixSignature(secret, { id: 'msg_1', timestamp: ts, signature: sig }, body, nowMs + 10 * 60_000)).toBe(false);
    expect(adapters.validSvixSignature(undefined, { id: 'msg_1', timestamp: ts, signature: sig }, body, nowMs)).toBe(false);
  });
});

describe('simulator and status', () => {
  it('stands in when no keys are present and says so plainly', async () => {
    const status = adapters.channelStatus('sms');
    if (status.mode === 'live') return; // a developer has real keys in this shell
    expect(status.connected).toBe(false);
    expect(status.message).toContain('Texting is not connected. Messages are not sent');
    const adapter = adapters.adapterFor('sms')!;
    const ok = await adapter.send({ id: '1', channel: 'sms', to: '+18055550142', subject: null, body: 'Hello' });
    expect(ok).toMatchObject({ ok: true, simulated: true, status: 'delivered' });
    const bad = await adapter.send({ id: '2', channel: 'sms', to: '+18055550000', subject: null, body: 'Hello' });
    expect(bad).toMatchObject({ ok: false, retry: false });
  });
  it('trims quoted history from an email reply', () => {
    expect(adapters.stripQuotedReply('Thanks, see you then.\n\nOn Mon, Dec 14, 2026 at 9:00 AM Harbor Care <care@example.test> wrote:\n> Your visit is on Tuesday')).toBe('Thanks, see you then.');
    expect(adapters.stripQuotedReply('Just this line')).toBe('Just this line');
  });
  it('turns carrier codes into plain reasons', () => {
    expect(adapters.twilioErrorText(30006)).toContain('landline');
    expect(adapters.twilioErrorText(99999, null)).toBe('The text could not be delivered.');
  });
});

describe('outside production', () => {
  it('never reaches a real phone, also with the provider’s keys present (COMM-211)', () => {
    const adapter = adapters.adapterFor('sms');
    expect(process.env.NODE_ENV).not.toBe('production'); expect(adapter?.live).not.toBe(true);
  });
});

describe('browser push', () => {
  it('signs a VAPID header a push service can verify', async () => {
    const { generateKeyPairSync, createPublicKey, verify } = await import('node:crypto');
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = privateKey.export({ format: 'jwk' });
    const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]).toString('base64url');
    const header = vapidAuthorization('https://push.example.test/send/abc', { publicKey: pub, privateKey: jwk.d!, subject: 'mailto:admin@example.test' }, 1_800_000_000_000);
    const token = /t=([^,]+)/.exec(header)![1]!;
    const [h, p, s] = token.split('.');
    expect(JSON.parse(Buffer.from(p!, 'base64url').toString())).toMatchObject({ aud: 'https://push.example.test', sub: 'mailto:admin@example.test' });
    expect(verify('SHA256', Buffer.from(`${h}.${p}`), { key: createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })), dsaEncoding: 'ieee-p1363' }, Buffer.from(s!, 'base64url'))).toBe(true);
    expect(header).toContain(`k=${pub}`);
  });
});

describe('ZeptoMail', () => {
  const key = 'fictional-webhook-key'; const nowMs = 1_800_000_000_000;
  const body = JSON.stringify({ event_name: ['hardbounce'], event_message: [{ email_info: { client_reference: 'our-id', to: [{ email_address: { address: 'x@example.test' } }] }, event_data: [{ object: 'hardbounce' }], request_id: 'their-id' }] });
  const header = (ts: number, text: string) => `ts=${ts};s=${encodeURIComponent(createHmac('sha256', key).update(text).digest('base64'))};s-algorithm=HmacSHA256`;
  it('accepts only a notice signed with the agent’s key, and not an old one', () => {
    expect(adapters.validZeptoSignature(key, header(nowMs, body), body, nowMs)).toBe(true);
    for (const [k, h, b, t] of [[key, header(nowMs, body), `${body} `, nowMs], ['other', header(nowMs, body), body, nowMs], [null, header(nowMs, body), body, nowMs], [key, '', body, nowMs], [key, header(nowMs - 3_600_000, body), body, nowMs], [key, header(nowMs, body).replace('HmacSHA256', 'none'), body, nowMs]] as const) expect(adapters.validZeptoSignature(k, h, b, t)).toBe(false);
  });
  it('reads bounces, deliveries and complaints, and leaves soft bounces to the service', () => {
    expect(adapters.zeptoNotices(JSON.parse(body))).toEqual([{ ids: ['our-id', 'their-id'], what: 'bounced', to: ['x@example.test'] }]);
    const one = (name: string) => adapters.zeptoNotices({ event_name: [name], event_message: [{ email_info: { client_reference: 'a' } }] })[0]?.what;
    expect([one('delivered'), one('feedback loop'), one('softbounce'), one('email_open')]).toEqual(['delivered', 'complaint', undefined, undefined]);
  });
  it('tries again only when the email surely did not arrive', async () => {
    const { env } = await import('../../src/env.js'); Object.assign(env, { ZEPTOMAIL_TOKEN: 'Zoho-enczapikey zz', ZEPTOMAIL_API_URL: 'https://mail.example.test/v1.1/email', MAIL_FROM: 'mail@example.test' });
    const send = (answer: () => Promise<Response>) => adapters.zeptoAdapter.send({ id: 'x', channel: 'email', to: 'a@example.test', subject: 'S', body: 'B' }, answer as never);
    const status = (n: number, text = '{}') => send(async () => new Response(text, { status: n }));
    expect(await status(429)).toMatchObject({ ok: false, retry: true }); expect(await status(401)).toMatchObject({ retry: false, error: 'The email account’s key was refused.' });
    for (const r of [await status(500), await send(async () => { throw new Error('timeout'); })]) expect(r).toMatchObject({ retry: false, error: expect.stringMatching(/^Unknown, check before sending again/) });
    expect(await send(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); })).toMatchObject({ retry: true });
    expect((await status(400, '{"error":{"details":[{"message":"Mandatory Field is empty","target":"subject"}]}}')).error).toContain('Mandatory Field is empty: subject');
    Object.assign(env, { ZEPTOMAIL_TOKEN: undefined, ZEPTOMAIL_API_URL: undefined, MAIL_FROM: undefined });
  });
});
