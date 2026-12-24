// The way of a signature request between its people, how they show who they are, and boxes with more than words. Fictional people.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', DEEPSEEK_API_KEY: 'stand-in-key', WEB_ORIGINS: 'https://app.example.test' }); });

const url = process.env.TEST_DATABASE_URL;
type Ctx = import('../../src/lib/context.js').Ctx;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('the way of a signature request', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let esign: typeof import('../../src/modules/documents/esign.js'); let path: typeof import('../../src/modules/documents/sign-path.js'); let identity: typeof import('../../src/modules/documents/sign-identity.js');
  let clock: typeof import('../../src/lib/clock.js'); let provider: typeof import('../../src/modules/assistant/provider.js');
  let ctx: Ctx; let ana: Ctx; let ed: Ctx; let agencyId: string; let refresh: () => Promise<void>;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  const outsider = (name: string, position: number, more: Record<string, unknown> = {}) => ({ kind: 'outside', name, position, email: `${name.replace(/\s/g, '.').toLowerCase()}@example.test`, ...more });
  const box = (signer: number, type: string, y: number, more: Record<string, unknown> = {}) => ({ signer, type, page: 1, x: 0.1, y, w: 0.3, h: 0.04, ...more });
  const row = async (request: string, name: string) => (await db.query<any>(`select * from sig_signer where request_id = $1 and name = $2`, [request, name]))[0];
  const kinds = async (request: string) => (await db.query<{ kind: string }>(`select kind from sig_event where request_id = $1`, [request])).map((e) => e.kind);
  const told = async (request: string) => (await db.query<{ to: string }>(`select "to" from outbox_message where related_id = $1 and kind = 'signature_request' order by created_at`, [request])).map((m) => m.to);
  const open = async (request: string, name: string) => (await esign.startInPerson(ana, request, (await row(request, name)).id)).token;
  const read = async (token: string) => { await esign.publicSample(token, ''); await esign.publicConsent(token, true, '', 'test'); await esign.publicDocument(token, '', 'test'); };
  const sign = async (request: string, name: string, more: Record<string, unknown> = {}) => { const token = await open(request, name); await read(token); return esign.publicSign(token, { method: 'tap', ...more } as any, '', 'test'); };
  let serial = 0;
  const made = async (signers: any[], fields: any[], setup: Record<string, unknown> = {}, who = ana) => {
    const template = await make('document_template', { name: `ZZTEST Agreement ${++serial}`, kind: 'letter', status: 'active', body: 'I agree.\n\nSignature: ____________________ Date: __________' });
    const r = await esign.createRequest(who, { templateId: template.id as string, signers }); await esign.saveSetup(who, r.id, { ...setup, signers, fields } as any); return r;
  };
  /** A real address of the signer, as in the message: identity checks count there and not on a device beside staff. */
  const ownLink = async (request: string, name: string) => { const got = await esign.issueLink(ana, request, (await row(request, name)).id); const [mail] = await db.query<any>(`select * from outbox_message where related_id = $1 order by created_at desc limit 1`, [request]); return (got.url ?? JSON.stringify(mail)).match(/\/sign\/([\w-]+)/)![1]!; };

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); esign = await import('../../src/modules/documents/esign.js'); path = await import('../../src/modules/documents/sign-path.js'); identity = await import('../../src/modules/documents/sign-identity.js');
    clock = await import('../../src/lib/clock.js'); provider = await import('../../src/modules/assistant/provider.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-flow-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Flow Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id;
    const add = (role: string, name: string, key: string) => addUserToAgency({ agencyId, roleId: a.roles[role]!, name, email: `${key}@${slug}.test`, password: 'violet-Harbor-lamp-42' });
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); const anaId = await add('supervisor', 'Ana Ortiz', 'ana'); const edId = await add('supervisor', 'Ed Itor', 'ed');
    refresh = async () => { ana = (await ctxForUser(agencyId, anaId))!; ed = (await ctxForUser(agencyId, edId))!; ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); }; await refresh();
  }, 120_000);
  beforeEach(() => clock.setClockOffset(0));
  afterAll(async () => { clock?.setClockOffset(0); identity?.setIdentityFetch(null); provider?.setProviderFetch(null); await db?.pool.end().catch(() => undefined); });

  describe('who is asked, and when', () => {
    const three = (more: Record<string, unknown>) => [outsider('Pat First', 1), outsider('Lou Maybe', 2, more), outsider('Kim Last', 3)];
    const fields = [box(0, 'signature', 0.3), box(0, 'dropdown', 0.4, { name: 'way', label: 'Way', props: { options: ['Bus', 'Car'] } }), box(1, 'signature', 0.5), box(2, 'signature', 0.6)];
    const answer = async (id: string, value: string) => ({ values: { [(await db.query<any>(`select id from sig_field where request_id = $1 and name = 'way'`, [id]))[0].id]: value } });
    it('passes over somebody an earlier answer made unnecessary, and asks them when it did not', async () => {
      const r = await made(three({ only_when: { field: 'way', value: 'Car' } }), fields); await esign.sendRequest(ana, r.id);
      expect(await told(r.id)).toEqual(['pat.first@example.test']);
      await sign(r.id, 'Pat First', await answer(r.id, 'Bus'));
      expect((await row(r.id, 'Lou Maybe')).status).toBe('skipped'); expect(await told(r.id)).toEqual(['pat.first@example.test', 'kim.last@example.test']); expect(await kinds(r.id)).toContain('skipped');
      await expect(open(r.id, 'Lou Maybe')).rejects.toThrow();
      expect((await sign(r.id, 'Kim Last')).completed).toBe(true); expect((await esign.verifyRequest(ana, r.id)).ok).toBe(true);
      const other = await made(three({ only_when: { field: 'way', value: 'Car' } }), fields); await esign.sendRequest(ana, other.id);
      await sign(other.id, 'Pat First', await answer(other.id, 'Car')); expect(await told(other.id)).toEqual(['pat.first@example.test', 'lou.maybe@example.test']);
    });
    it('refuses a way that cannot work before anything is sent', async () => {
      const send = async (signers: any[], f: any[] = fields, setup = {}) => { const r = await made(signers, f, setup); return esign.sendRequest(ana, r.id); };
      await expect(send(three({ only_when: { field: 'nothing', value: 'x' } }))).rejects.toThrow('no field is named');
      await expect(send(three({ only_when: { field: 'way', value: 'Car' } }), fields, { order_mode: 'parallel' })).rejects.toThrow('must sign before them');
      await expect(send([outsider('Pat First', 1), outsider('Lou Maybe', 2, { wait_days: 60 })], fields.slice(0, 3))).rejects.toThrow('after the request expires');
    });
    it('waits the days it was told, then asks by itself, or at once when the sender says so', async () => {
      const wait = () => made(three({ wait_days: 3 }), fields); const r = await wait(); await esign.sendRequest(ana, r.id); await sign(r.id, 'Pat First', await answer(r.id, 'Bus'));
      expect(await told(r.id)).toEqual(['pat.first@example.test']); expect((await row(r.id, 'Lou Maybe')).not_before).toBeTruthy(); await expect(open(r.id, 'Lou Maybe')).rejects.toThrow();
      expect(await path.releaseWaiting(clock.now())).toBe(0);
      clock.setClockOffset(3 * 86_400_000 + 60_000); expect(await path.releaseWaiting(clock.now())).toBe(1); expect(await path.releaseWaiting(clock.now())).toBe(0); expect((await told(r.id)).at(-1)).toBe('lou.maybe@example.test');
      clock.setClockOffset(0); const soon = await wait(); await esign.sendRequest(ana, soon.id); await sign(soon.id, 'Pat First', await answer(soon.id, 'Bus'));
      await expect(path.askNow(ana, soon.id, (await row(soon.id, 'Kim Last')).id)).rejects.toThrow('not waiting');
      await path.askNow(ana, soon.id, (await row(soon.id, 'Lou Maybe')).id); expect((await told(soon.id)).at(-1)).toBe('lou.maybe@example.test'); expect(await kinds(soon.id)).toContain('asked_early');
    });
    it('lets a colleague change the document first, and nobody else pass it on', async () => {
      const people = [{ kind: 'staff', name: 'Ed Itor', user_id: ed.user.id, role: 'editor', position: 1 }, outsider('Pat First', 2)];
      await expect((async () => { const r = await made([{ ...people[0], position: 3 }, people[1]], [box(1, 'signature', 0.3)]); await esign.sendRequest(ana, r.id); })()).rejects.toThrow('before everyone who signs');
      const r = await made(people, [box(1, 'signature', 0.3)]); await esign.sendRequest(ana, r.id); expect(await told(r.id)).toEqual([]);
      await expect(path.finishEditing(ana, r.id)).rejects.toThrow('not the editor');
      const { correctFields } = await import('../../src/modules/documents/sign-after.js'); const pat = await row(r.id, 'Pat First');
      await correctFields(ed, r.id, [{ ...box(0, 'signature', 0.3), signer: pat.id }, { ...box(0, 'text', 0.4, { label: 'Plate' }), signer: pat.id }] as any);
      await path.finishEditing(ed, r.id); expect(await told(r.id)).toEqual(['pat.first@example.test']); await expect(path.finishEditing(ed, r.id)).rejects.toThrow();
      await expect(correctFields(ed, r.id, [])).rejects.toThrow(); expect(await db.query(`select 1 from sig_field where request_id = $1`, [r.id])).toHaveLength(2);
    });
  });

  it('proposes boxes where the document has room for them, and places none by itself', async () => {
    let sent: any[] = []; let answers: string[] = []; provider.setProviderFetch((async (_u: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta: { content: answers.shift() ?? '{}' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }) as never);
    const { suggestFields, linesOf } = await import('../../src/modules/documents/sign-suggest.js'); const { readBlob } = await import('../../src/modules/documents/storage.js');
    const r = await made([outsider('Pat First', 1)], []); const [doc] = await db.query<any>(`select d.sha256 from o_signature_request r join o_document d on d.id = r.document_id where r.id = $1`, [r.id]);
    const lines = await linesOf(await readBlob(agencyId, doc.sha256)); const at = lines.findIndex((l) => l.blanks.length > 1); expect(at).toBeGreaterThanOrEqual(0);
    answers = [JSON.stringify({ fields: [{ line: 999, recipient: 1, type: 'signature', where: 'blank', label: null }] }), JSON.stringify({ fields: [{ line: at + 1, recipient: 1, type: 'signature', where: 'blank', blank: 1, label: null }, { line: at + 1, recipient: 1, type: 'date', where: 'blank', blank: 2, label: null }] })];
    const { proposals } = await suggestFields(ana, r.id); expect(sent).toHaveLength(2); expect(proposals.map((p) => p.type)).toEqual(['signature', 'date']); expect(proposals[1]!.x).toBeGreaterThan(proposals[0]!.x + 0.05);
    expect(JSON.stringify(sent)).not.toContain('Pat First'); const before = await db.query(`select 1 from sig_field where request_id = $1`, [r.id]); expect(before).toHaveLength(0);
    sent = []; await engine.updateRecord(ctx, 'signature_request', r.id, { sensitive_tags: ['mental_health'] }, { system: true }).catch(() => undefined);
    const [tagged] = await db.query<any>(`select 1 as yes from o_signature_request where id = $1`, [r.id]); if (!tagged) { await expect(suggestFields(ana, r.id)).rejects.toThrow(); expect(sent).toHaveLength(0); }
  });

  describe('who they are', () => {
    const one = async (more: Record<string, unknown>) => { const r = await made([outsider('Pat First', 1, more)], [box(0, 'signature', 0.3)]); return r; };
    it('takes the code the sender told them, and stops after too many guesses', async () => {
      const none = await one({ identity: 'access_code' }); await expect(esign.sendRequest(ana, none.id)).rejects.toThrow('Add an access code');
      await expect(one({ identity: 'access_code', access_code: '111111' })).rejects.toThrow('harder to guess');
      const r = await one({ identity: 'access_code', access_code: 'Lemon-42' }); await esign.sendRequest(ana, r.id); expect((await row(r.id, 'Pat First')).access_hash).not.toContain('LEMON');
      expect(JSON.stringify(await esign.requestDetail(ana, r.id))).not.toContain('access_hash');
      const token = await ownLink(r.id, 'Pat First'); expect(await esign.publicState(token)).toMatchObject({ step: 'identity', identity: { method: 'access_code' } });
      await expect(esign.publicConsent(token, true, '', 't')).rejects.toThrow('confirm who you are'); await expect(esign.publicIdentity(token, { access_code: 'lemon43' }, '')).rejects.toThrow();
      await esign.publicIdentity(token, { access_code: 'lemon 42' }, ''); expect((await esign.publicState(token)).step).not.toBe('identity');
      const again = await one({ identity: 'access_code', access_code: 'Lemon-42' }); await esign.sendRequest(ana, again.id); const locked = await ownLink(again.id, 'Pat First');
      for (let i = 0; i < 12; i++) await esign.publicIdentity(locked, { access_code: `wrong${i}0` }, '').catch(() => undefined); await expect(esign.publicIdentity(locked, { access_code: 'Lemon-42' }, '')).rejects.toThrow();
    });
    it('reads a code out by phone only when the agency has a line', async () => {
      const r = await one({ identity: 'phone_code', phone: '(805) 555-0142' }); await expect(esign.sendRequest(ana, r.id)).rejects.toThrow('not connected');
      await db.query(`update agency set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('visits', coalesce(settings->'visits', '{}'::jsonb) || $2::jsonb) where id = $1`, [agencyId, JSON.stringify({ phoneLine: '(805) 555-0100' })]); await refresh();
      await esign.sendRequest(ana, r.id); const token = await ownLink(r.id, 'Pat First'); const said: any = await esign.publicSendCode(token, ''); expect(said.sent_to).toBe('•••42'); expect(said.simulated_code).toMatch(/^\d{6}$/);
      const wrong = said.simulated_code === '000000' ? '111111' : '000000'; await expect(esign.publicIdentity(token, { code: wrong }, '')).rejects.toThrow(); await esign.publicIdentity(token, { code: said.simulated_code }, ''); expect((await esign.publicState(token)).step).not.toBe('identity');
    });

    describe('with an outside service', () => {
      const issuer = 'https://id.example.test'; let claims: Record<string, unknown> = {}; let nonce = ''; let sent: string[] = []; let key: any; let jwk: any;
      beforeAll(async () => {
        const jose = await import('jose'); const pair = await jose.generateKeyPair('RS256'); key = pair.privateKey; jwk = { ...(await jose.exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
        const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
        identity.setIdentityFetch((async (to: any, init: any) => {
          const at = String(to); sent.push(`${at} ${init?.body ?? ''}`);
          if (at.endsWith('openid-configuration')) return answer({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
          if (at.endsWith('/keys')) return answer({ keys: [jwk] });
          return answer({ id_token: await new jose.SignJWT({ nonce, ...claims }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience('client-1').setSubject('s').setIssuedAt().setExpirationTime('5m').sign(key) });
        }) as never);
        await (await import('../approve-service.js')).approveService('identity', 'id.example.test');
      });
      const connect = (kind: 'SIGN_SSO' | 'SIGN_ID') => Object.assign(process.env, { [`${kind}_ISSUER`]: issuer, [`${kind}_CLIENT_ID`]: 'client-1', [`${kind}_CLIENT_SECRET`]: 'secret-1', [`${kind}_NAME`]: 'ZZTEST ID' });
      const go = async (token: string, person: Record<string, unknown>, change: { state?: string; nonce?: string } = {}) => { const { url: to, state } = await esign.publicIdentityStart(token); nonce = change.nonce ?? new URL(to).searchParams.get('nonce')!; claims = person; await esign.publicIdentity(token, { state: change.state ?? state, code: 'abc' }, ''); return state; };
      it('says "not connected" until the service is there, and then needs the same email address', async () => {
        const r = await one({ identity: 'sso' }); await expect(esign.sendRequest(ana, r.id)).rejects.toThrow('not connected');
        connect('SIGN_SSO'); await expect(esign.sendRequest(ana, r.id)).rejects.toThrow('only for an agency with real records');
        await (await import('../sending.js')).allowSending(agencyId); await refresh(); await esign.sendRequest(ana, r.id); const token = await ownLink(r.id, 'Pat First'); expect(await esign.publicState(token)).toMatchObject({ step: 'identity', identity: { method: 'sso', by: 'ZZTEST ID' } });
        await expect(go(token, { email: 'somebody@example.test', email_verified: true })).rejects.toThrow(); await expect(go(token, { email: 'pat.first@example.test', email_verified: false })).rejects.toThrow();
        await expect(go(token, { email: 'pat.first@example.test' }, { nonce: 'another' })).rejects.toThrow(); await expect(go(token, { email: 'pat.first@example.test' }, { state: 'made-up' })).rejects.toThrow();
        const state = await go(token, { email: 'Pat.First@example.test', email_verified: true }); expect((await esign.publicState(token)).step).not.toBe('identity');
        expect((await row(r.id, 'Pat First')).proof.words).toContain('ZZTEST ID'); await expect(esign.publicIdentity(token, { state, code: 'abc' }, '')).rejects.toThrow();
        // The service hears nothing of the document or the agency.
        for (const word of ['ZZTEST Agreement', 'Flow Agency', 'pat.first']) expect(sent.join(' ')).not.toContain(word);
      });
      it('compares a government ID with the names and, for a member, the date of birth', async () => {
        connect('SIGN_ID'); const m = await make('member', { first_name: 'Zztest', last_name: 'Núñez', date_of_birth: '1980-02-03', status: 'active', email: 'zz.nunez@example.test', ok_email: true });
        await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'email','zz.nunez@example.test','member',$2,now(),now())`, [agencyId, m.id]);
        const signer = { kind: 'member', name: 'Zztest Núñez', email: 'zz.nunez@example.test', member_id: m.id, identity: 'id_check', position: 1 };
        const template = await make('document_template', { name: 'ZZTEST Own', kind: 'letter', status: 'active', body: 'I agree.' }); const r = await esign.createRequest(ana, { templateId: template.id as string, memberId: m.id as string, signers: [signer] as any }); await esign.saveSetup(ana, r.id, { signers: [signer] as any, fields: [box(0, 'signature', 0.3)] as any }); await esign.sendRequest(ana, r.id);
        const token = await ownLink(r.id, 'Zztest Núñez'); const id = { given_name: 'ZZTEST', family_name: 'NUNEZ', birthdate: '1980-02-03' };
        await expect(go(token, { ...id, birthdate: '1980-02-04' })).rejects.toThrow(); await expect(go(token, { ...id, family_name: 'Other' })).rejects.toThrow(); await go(token, id); expect((await esign.publicState(token)).step).not.toBe('identity');
      });
    });
  });

  it('says things in the agency’s own words, and its Spanish only once somebody checked it', async () => {
    const { saveSigningSettings } = await import('../../src/modules/documents/sign-after.js'); const words = async (wording: any) => { await saveSigningSettings({ ...ctx, agency: ana.agency }, { wording } as any); await refresh(); };
    await expect(words({ en: { ask: 'Go to https://x.example.test' }, es: {}, es_reviewed_by: '' })).rejects.toThrow('Leave out links');
    const es = { ask: '{agency} necesita su firma, por favor.' }; await words({ en: { ask_subject: 'Please sign for {agency}', ask: 'Hello from {agency}.', welcome: 'Welcome.', thanks: 'Thanks from all of us.' }, es, es_reviewed_by: '' });
    const last = async (id: string) => (await db.query<any>(`select subject, body from outbox_message where related_id = $1 order by created_at desc limit 1`, [id]))[0];
    const ask = async (language: string) => { const r = await made([outsider('Pat First', 1, { language })], [box(0, 'signature', 0.3)]); await esign.sendRequest(ana, r.id); return r.id; };
    const first = await ask('en'); const mail = await last(first); expect(mail.subject).toBe(`Please sign for ${ana.agency.name}`); expect(mail.body).toContain(`Hello from ${ana.agency.name}. You can read and sign it online.`); expect(mail.body).toContain('only for you');
    expect((await esign.publicState(await open(first, 'Pat First')) as any).own_words.en).toEqual({ welcome: 'Welcome.', thanks: 'Thanks from all of us.' });
    expect((await last(await ask('es'))).body).toContain('le pide su firma'); await words({ en: {}, es, es_reviewed_by: 'ZZTEST Translator, Dec 1' }); expect((await last(await ask('es'))).body).toContain('necesita su firma, por favor');
    // Changed Spanish has to be read again.
    await words({ en: {}, es: { ask: 'Firme ahora.' }, es_reviewed_by: 'ZZTEST Translator, Dec 1' }); expect((await last(await ask('es'))).body).toContain('le pide su firma'); await words({ en: {}, es: {}, es_reviewed_by: '' });
  });

  it('keeps the daily copies of the trail outside the database, and notices when one was changed', async () => {
    const { chmod, mkdtemp, readdir, rm, writeFile } = await import('node:fs/promises'); const dir = await mkdtemp('/tmp/zz-anchors-'); process.env.ANCHOR_DIR = dir;
    try {
      const r = await made([outsider('Pat First', 1)], [box(0, 'signature', 0.3)]); await esign.sendRequest(ana, r.id); await sign(r.id, 'Pat First'); await db.query(`delete from sig_anchor where agency_id = $1`, [agencyId]);
      await esign.anchorChains(); const [name] = await readdir(`${dir}/${agencyId}`); const at = `${dir}/${agencyId}/${name}`; const kept = async () => (await esign.verifyRequest(ana, r.id)).checks.find((c) => c.label.includes('outside the database'));
      expect(await kept()).toMatchObject({ ok: true }); const { keepAnchor } = await import('../../src/modules/documents/sign-anchors.js'); await keepAnchor({ agencyId, day: name!.slice(0, 10), hash: 'other', events: 1, at: '' }); expect(await kept()).toMatchObject({ ok: true });
      await chmod(at, 0o600); await writeFile(at, JSON.stringify({ day: name!.slice(0, 10), hash: 'other' })); expect(await kept()).toMatchObject({ ok: false }); await rm(at, { force: true }); expect(await kept()).toMatchObject({ ok: false });
    } finally { await db.query(`update sig_anchor set kept = false where agency_id = $1`, [agencyId]); delete process.env.ANCHOR_DIR; await rm(dir, { recursive: true, force: true }); }
  });

  describe('sealed by an outside trust service', () => {
    const base = 'https://seal.example.test/csc/v2'; let sent: string[] = []; let down = false; let file: Awaited<ReturnType<typeof import('../seal-certificate.js')['sealFileFor']>>; let wrong = false;
    let sealer: typeof import('../../src/modules/documents/sealer.js');
    beforeAll(async () => {
      const { sealFileFor } = await import('../seal-certificate.js'); file = await sealFileFor('zz'); const other = await sealFileFor('zz'); sealer = await import('../../src/modules/documents/sealer.js'); const { constants, privateEncrypt } = await import('node:crypto');
      Object.assign(process.env, { SEAL_SERVICE_URL: base, SEAL_SERVICE_CLIENT_ID: 'c', SEAL_SERVICE_CLIENT_SECRET: 's', SEAL_SERVICE_CREDENTIAL: 'k1', SEAL_SERVICE_PIN: '1234' });
      sealer.setSealFetch((async (to: any, init: any) => {
        if (down) throw new Error('down'); const at = String(to); sent.push(`${at} ${init.body}`); const answer = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
        if (at.endsWith('/token')) return answer({ access_token: 't' }); if (at.endsWith('/info')) return answer({ cert: { certificates: [file.certificate.toString('base64')] } }); if (at.endsWith('/authorize')) return answer({ SAD: 'sad' });
        const hash = Buffer.from(JSON.parse(init.body).hashes[0], 'base64'); expect(hash).toHaveLength(32);
        return answer({ signatures: [privateEncrypt({ key: wrong ? other.key : file.key, padding: constants.RSA_PKCS1_PADDING }, Buffer.concat([Buffer.from('3031300d060960864801650304020105000420', 'hex'), hash])).toString('base64')] });
      }) as never);
      await (await import('../sending.js')).allowSending(agencyId); await refresh();
    });
    afterAll(() => { sealer.setSealFetch(null); for (const k of Object.keys(process.env)) if (k.startsWith('SEAL_SERVICE_')) delete process.env[k]; });
    const status = async (id: string) => (await db.query<any>(`select status, signed_sha256 from o_signature_request where id = $1`, [id]))[0];
    const ready = async () => { const r = await made([outsider('Pat First', 1)], [box(0, 'signature', 0.3)]); await esign.sendRequest(ana, r.id); await sign(r.id, 'Pat First'); return r.id; };
    it('waits when the service may not be used or does not answer, and finishes by itself later', async () => {
      const id = await ready(); expect(sent).toEqual([]); expect(await status(id)).toMatchObject({ status: 'partly_signed', signed_sha256: null }); expect(await kinds(id)).toContain('seal_waiting');
      await (await import('../approve-service.js')).approveService('seal', 'seal.example.test'); down = true; await esign.signatureSweep(); expect((await status(id)).status).toBe('partly_signed'); down = false;
      wrong = true; await esign.signatureSweep(); expect((await status(id)).status).toBe('partly_signed'); wrong = false; await esign.signatureSweep(); expect((await status(id)).status).toBe('completed');
      expect((await kinds(id)).filter((k) => k === 'seal_waiting')).toHaveLength(1); expect((await kinds(id)).filter((k) => k === 'completed')).toHaveLength(1);
    });
    it('gives the service a hash only, and makes a seal that others can check', async () => {
      sent = []; const id = await ready(); const done = await status(id); expect(done.status).toBe('completed'); const { readBlob } = await import('../../src/modules/documents/storage.js'); const { sealHolds } = await import('../seal-certificate.js');
      const pdf = await readBlob(agencyId, done.signed_sha256); expect(await sealHolds(pdf, file.certificate)).toBe(true); const changed = Buffer.from(pdf); changed[200] = changed[200]! ^ 1; expect(await sealHolds(changed, file.certificate)).toBe(false);
      for (const word of ['Pat', 'ZZTEST', ana.agency.name, id]) expect(sent.join(' ')).not.toContain(word); expect(Math.max(...sent.map((x) => x.length))).toBeLessThan(400);
    });
  });

  describe('nothing signs for a person', () => {
    it('takes a signature only from the person’s own link, once, and never from their colleague', async () => {
      const r = await made([outsider('Pat First', 1), { kind: 'staff', name: 'Ed Itor', user_id: ed.user.id, position: 1 }], [box(0, 'signature', 0.3), box(1, 'signature', 0.5)], { order_mode: 'parallel' }); await esign.sendRequest(ana, r.id);
      await expect(esign.myLink(ana, r.id)).rejects.toThrow(); await expect(open(r.id, 'Ed Itor')).rejects.toThrow(); await expect(esign.publicSign('x'.repeat(43), { method: 'tap' }, '', 'test')).rejects.toThrow();
      const { mySignature } = await import('../../src/modules/documents/sign-after.js'); expect(mySignature.length).toBe(1);
      const token = await open(r.id, 'Pat First'); await expect(esign.publicSign(token, { method: 'tap' }, '', 'test')).rejects.toThrow(); await read(token);
      await expect(esign.publicSign(token, { method: 'type', typed: '' } as any, '', 'test')).rejects.toThrow(); await expect(esign.publicSign(token, { method: 'draw' } as any, '', 'test')).rejects.toThrow(); expect((await row(r.id, 'Pat First')).signature_image).toBeNull();
    });
    it('has one place that writes a signature, and it reads only what the signer sent', async () => {
      const { readdir, readFile } = await import('node:fs/promises'); const files = (await readdir('src', { recursive: true })).filter((f) => f.endsWith('.ts')).map((f) => f.replaceAll('\\', '/')); const writers: string[] = [];
      for (const f of files) { const text = await readFile(`src/${f}`, 'utf8'); for (const m of text.matchAll(/(update|insert into) sig_signer[^`]*signature_(image|text) *=/g)) writers.push(`${f}: ${m[2]}`); if (/insert into sig_signer[^`)]*signature_/.test(text)) writers.push(`${f}: insert`); }
      expect(writers).toEqual(['modules/documents/esign.ts: text']);
    });
  });

  it('asks staff once to agree to signing on a screen, and again after they asked for paper', async () => {
    const mine = async () => { const r = await made([{ kind: 'staff', name: 'Ed Itor', user_id: ed.user.id, position: 1 }], [box(0, 'signature', 0.3)]); await esign.sendRequest(ana, r.id); const link = await esign.myLink(ed, r.id); return { id: r.id, token: link.url.split('/').at(-1)! }; };
    const first = await mine(); const before = await esign.publicState(first.token) as any; expect(before.step).toBe('consent'); expect(before.lasting).toBe('staff'); await read(first.token);
    const second = await mine(); expect((await esign.publicState(second.token) as any).step).toBe('sign'); expect(await kinds(second.id)).toContain('agreement_on_file');
    const outside = await made([outsider('Pat First', 1)], [box(0, 'signature', 0.3)]); await esign.sendRequest(ana, outside.id); expect((await esign.publicState(await open(outside.id, 'Pat First')) as any).lasting).toBeNull();
    await esign.publicAsk(second.token, 'paper', 'en', ''); expect((await esign.publicState((await mine()).token) as any).step).toBe('consent');
  });

  it('draws a typed name in the handwriting that was chosen, and in plain letters where that hand has none', async () => {
    const { handLine } = await import('../../src/lib/any-script.js'); const drawn = [1, 2, 3].map((n) => handLine('José Núñez', n, 20)!); expect(new Set(drawn.map((d) => d.svg)).size).toBe(3); for (const d of drawn) expect(d.width).toBeGreaterThan(30);
    expect(handLine('Pat First', 0, 20)).toBeNull(); expect(handLine('Нина', 3, 20) === null || handLine('王芳', 3, 20) === null).toBe(true);
    for (const [name, style] of [['Pat First', 2], ['王芳', 2]] as const) { const r = await made([outsider(name, 1)], [box(0, 'signature', 0.3)]); await esign.sendRequest(ana, r.id); expect((await sign(r.id, name, { method: 'type', typed: name, style })).completed).toBe(true); expect((await row(r.id, name)).signature_style).toBe(2); expect((await esign.verifyRequest(ana, r.id)).ok).toBe(true); }
  });

  it('keeps a drawing in its box, and only one that was drawn', async () => {
    const sharp = (await import('sharp')).default; const noise = Buffer.from(Array.from({ length: 60 * 40 * 3 }, (_, i) => (i * 131) % 251)); const drawing = `data:image/png;base64,${(await sharp(noise, { raw: { width: 60, height: 40, channels: 3 } }).png().toBuffer()).toString('base64')}`;
    const r = await made([outsider('Pat First', 1)], [box(0, 'signature', 0.3), box(0, 'drawing', 0.4, { label: 'Where it hurts', h: 0.2 })]); await esign.sendRequest(ana, r.id); const token = await open(r.id, 'Pat First'); await read(token);
    const [field] = await db.query<any>(`select id from sig_field where request_id = $1 and type = 'drawing'`, [r.id]); const go = (drawings?: Record<string, string>) => esign.publicSign(token, { method: 'tap', drawings } as any, '', 'test');
    await expect(go()).rejects.toThrow('Where it hurts'); await expect(go({ [field.id]: 'data:image/png;base64,AAAA' })).rejects.toThrow();
    expect((await go({ [field.id]: drawing })).completed).toBe(true); expect((await db.query<any>(`select value, length(image) as size from sig_field where id = $1`, [field.id]))[0]).toMatchObject({ value: 'Drawing' }); expect((await esign.verifyRequest(ana, r.id)).ok).toBe(true);
  });

});
