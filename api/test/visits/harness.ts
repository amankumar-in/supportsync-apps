// One agency with its staff, a video room and two people in it, for the visit tests.
import Fastify, { type FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { Ctx } from '../../src/lib/context.js';

export async function visitHarness(url: string) {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let actions: typeof import('../../src/modules/scheduling/actions.js');
  let visits: typeof import('../../src/modules/visits/service.js'); let rec: typeof import('../../src/modules/visits/recordings.js'); let run: typeof import('../../src/platform/actions.js')['runAction'];
  let app: FastifyInstance; let admin: Ctx; let ana: Ctx; let ben: Ctx; let priya: Ctx; let tom: Ctx; let program: string;

  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const fresh = async (...list: Ctx[]) => { for (const c of list) c.agency = (await db.query<Ctx['agency']>(`select * from agency where id = $1`, [c.agency.id]))[0]!; };
  const connect = async (ticket: string) => {
    const got: Array<Record<string, any>> = []; const ws: WebSocket = await app.injectWS(`/api/visits/live?ticket=${ticket}`); ws.on('message', (d) => got.push(JSON.parse(d.toString())));
    const until = async (test: (m: Record<string, any>) => boolean, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const i = got.findIndex(test); if (i >= 0) return got.splice(i, 1)[0]!; await new Promise((r) => setTimeout(r, 15)); } throw new Error(`No such message. Got: ${JSON.stringify(got).slice(0, 900)}`); };
    await until((m) => m.t === 'welcome'); return { got, until, send: (m: Record<string, unknown>) => ws.send(JSON.stringify(m)), close: () => ws.terminate() };
  };
  const member = async (more: Record<string, unknown> = {}, consents = ['telehealth_video', 'telehealth_audio', 'ai_assistance']) => {
    const m = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Zed', last_name: `Vega ${Math.random().toString(36).slice(2, 7)}`, date_of_birth: '1980-01-15', status: 'active', phone: '805-555-0142', care_manager_id: ana.user.id, ...more }, { system: true });
    for (const type of consents) await consent(m.id, type); return m.id;
  };
  const consent = (memberId: string, type: string) => engine.createRecord(admin, 'consent', { member_id: memberId, type, method: 'written', signed_on: '2027-03-01', signers: ['member'], signer_name: 'Zztest Vega' }, { system: true, skipHooks: true });
  const book = async (memberId: string, start: string, location = 'telehealth', ctx = ana) => { const at = new Date(start); return String((await actions.createEvent(ctx, { title: 'Check-in', kind: 'appointment', member_id: memberId, staff_id: ctx.user.id, start_at: at.toISOString(), end_at: new Date(at.getTime() + 30 * 60_000).toISOString(), location_type: location }, { force: true } as never)).event!.id); };
  /** A running video visit with the host and the member inside. */
  const inRoom = async (memberId: string, start: string) => {
    setNow(start); const event = await book(memberId, start); const { id } = await visits.openForEvent(ana, event); const [e] = await db.query<{ telehealth_room: string }>(`select telehealth_room from o_calendar_event where id = $1`, [event]);
    const host = await connect((await visits.staffSeat(ana, id)).ticket); const seat = await visits.publicJoin(e!.telehealth_room, { name: 'Zed R.' }); const guest = await connect(seat.ticket);
    host.send({ t: 'admit', seat: seat.seatId }); await guest.until((m) => m.t === 'welcome'); return { id, room: e!.telehealth_room, host, guest };
  };
  const state = (s: string, reason?: string) => (m: Record<string, any>) => m.t === 'recording' && m.state === s && (!reason || m.reason === reason);
  const kinds = async (id: string) => (await db.query<{ kind: string }>(`select kind from visit_log where visit_id = $1 order by at, id`, [id])).map((r) => r.kind);
  const trail = async (event: string) => (await db.query<{ action: string }>(`select action from audit_log where agency_id = $1 and action = $2`, [ana.agency.id, event])).length;
  const agree = async (r: Awaited<ReturnType<typeof inRoom>>) => { r.host.send({ t: 'recording_ask' }); await r.guest.until(state('asking')); r.guest.send({ t: 'recording_answer', agree: true }); const on = await r.host.until(state('on')); await r.guest.until(state('on')); return on; };

    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PUBLIC_WEB_URL: 'https://app.example.test', CALENDAR_TOKEN_KEY: 'zztest-only-calendar-token-key-0123456789', MIGRATION_KEY: process.env.MIGRATION_KEY ?? 'zztest-only-migration-key-0123456789' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await (await import('../../src/modules/scheduling/tables.js')).ensureSchedulingTables();
    actions = await import('../../src/modules/scheduling/actions.js'); visits = await import('../../src/modules/visits/service.js'); rec = await import('../../src/modules/visits/recordings.js'); run = (await import('../../src/platform/actions.js')).runAction;
    const access = await import('../../src/modules/scheduling/access.js'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-visits-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Capture Agency', slug, timezone: 'America/Los_Angeles' }); await (await import('../../src/modules/platform-console/tenant-info.js')).patchPlatformInfo(agency.id, { kind: 'demo' } as never); const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string, all = false): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' }); const [r] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]);
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const permissions = new Set(r!.permissions);
      const ctx: Ctx = { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: all ? 'all' : 'team' }, permissions, can: (p: string) => permissions.has(p), ip: '127.0.0.1', userAgent: 'test' } as Ctx;
      await access.ensurePersonalCalendar(ctx); return ctx;
    };
    admin = await person('Avery Admin', 'agency_admin', true); ana = await person('Ana Ortiz', 'care_manager'); ben = await person('Ben Cho', 'care_manager'); priya = await person('Priya Privacy', 'privacy_officer', true); tom = await person('Tom Trainee', 'trainee', true);
    program = (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true })).id;
    app = Fastify(); await app.register((await import('@fastify/websocket')).default); await app.register((await import('../../src/routes/visits.js')).visitRoutes); await app.ready(); setNow('2027-04-20T17:00:00Z');

  /** Meets everything recording, transcription and AI drafts ask for, through the records the app itself uses. */
  const openGate = async () => {
    const { saveAnswer } = await import('../../src/modules/platform-console/readiness/questionnaire.js'); await saveAnswer(ana.agency.id, 'Q21', 'yes', { name: 'ZZTEST Owner', via: 'agency', userId: admin.user.id } as never);
    const { addStarterForms, allForms, saveForm } = await import('../../src/modules/consents/forms.js'); await addStarterForms(admin); const form = (await allForms(ana.agency.id)).find((f) => f.questions.some((q) => q.consent_type === 'recording'))!; const t = form.wording.english.texts; const fill = (s?: string) => (s ?? '').replace(/\[[\p{Lu}][^\]\p{Ll}]{2,}\]/gu, 'ZZTEST filled');
    await saveForm(admin, { form_key: form.key, name: form.name, consent_type: form.consent_type, valid_months: form.valid_months, body: fill(t.body), summary: fill(t.summary) || null, what_it_means: fill(t.what_it_means) || null, verbal_allowed: form.verbal_allowed, verbal_script: fill(t.verbal_script) || null, in_use: true, questions: form.questions.map((q) => ({ key: q.key, text: q.text, answers: q.answers, yes: q.yes, consent_type: q.consent_type })) } as never);
    await db.query(`update agency set settings = jsonb_set(jsonb_set(settings, '{visits}', coalesce(settings->'visits', '{}'::jsonb)), '{visits,speechToText}', '"simulator"') where id = $1`, [ana.agency.id]); await fresh(admin);
    for (const on of [{ recording: true }, { transcription: true }, { notes: true }]) { await run(admin, 'save_recording_rules', on); await fresh(admin); } await fresh(admin, ana, ben, priya, tom);
  };
  const close = async () => { clock.setClockOffset(0); await app.close(); await new Promise((r) => setTimeout(r, 300)); await db.pool.end(); };
  return { db, engine, actions, visits, rec, run, app, admin, ana, ben, priya, tom, program, setNow, fresh, connect, member, consent, book, inRoom, state, kinds, trail, agree, openGate, close };
}
