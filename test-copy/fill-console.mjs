// Made-up work for the console of the test copy, once: agencies, an unfinished setup, stuck messages, an announcement, playbooks, cover, proof, an approval that waits.
export async function fillConsole(db, inside, here, password) {
  const cookies = {}; const plus = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const signIn = async (who) => { const r = await fetch(`${inside}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: here, 'x-forwarded-for': '10.3.0.1' }, body: JSON.stringify({ email: `${who}@demo.supportsync.test`, password }) }); cookies[who] = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '); return r.ok; };
  const call = async (path, json, method = json === undefined ? 'GET' : 'POST', who = 'admin') => { const r = await fetch(`${inside}${path}`, { method, headers: { cookie: cookies[who], origin: here, ...(json === undefined ? {} : { 'content-type': 'application/json' }) }, ...(json === undefined ? {} : { body: JSON.stringify(json) }) }); const text = await r.text(); if (!r.ok) console.log(`test copy: console ${method} ${path} ${r.status} ${text.slice(0, 300)}`); try { return JSON.parse(text); } catch { return null; } };
  const part = async (name, run) => { try { await run(); } catch (e) { console.log(`test copy: ${name} not filled`, e?.message ?? e); } };
  const [{ id: me }] = (await db.query(`select id from "user" where email = 'admin@demo.supportsync.test'`)).rows; const [{ id: second }] = (await db.query(`select id from "user" where email = 'supervisor@demo.supportsync.test'`)).rows;
  await db.query(`insert into platform_admin (user_id, role) values ($1, 'admin'), ($2, 'admin') on conflict do nothing`, [me, second]);
  await db.query(`insert into pc_flag (key, name, type, owner_name, on_for_all, percent, created_at, created_by_name) values ('hiring_checks', 'Hiring checks', 'release', 'Test copy', true, 100, now(), 'Test copy') on conflict (key) do update set on_for_all = true, percent = 100`);
  if (!(await signIn('admin')) || !(await signIn('supervisor'))) { console.log('test copy: console sign-in refused'); return; }
  await call('/api/console/confirm', { password }); await call('/api/console/confirm', { password }, 'POST', 'supervisor');
  const setup = { real: 'demo', kinds: ['care_management'], counties: ['santa_barbara'], programs: ['ecm'], plans: ['P01'], billing: 'agency', staff: '1 to 10', members: 20, records: 'spreadsheets', endsOn: plus(30), examples: false };
  await part('setups', async () => {
    for (const name of ['Bright Path Care (demo)', 'Coastal Family Support (demo)']) { const d = await call('/api/console/guided-setup', { answers: { ...setup, name } }); if (d) await call(`/api/console/guided-setup/${d.id}/run`, { version: d.version }); }
    const d = await call('/api/console/guided-setup', { answers: {} }); if (d) await call(`/api/console/guided-setup/${d.id}`, { version: d.version, step: 4, answers: { ...setup, name: 'Valley Home Services (demo)' }, leftOut: [] }, 'PUT');
  });
  const agencies = (await db.query(`select id, name from agency order by created_at`)).rows; const box = agencies.find((a) => a.name.startsWith('Bright')) ?? agencies[0];
  await part('stuck', async () => { for (const [n, error, ago] of [[6, 'The email service did not answer', 900], [3, 'There’s no phone number or email address to send it to.', 9000], [2, 'A file in this message couldn’t be read. Attach it again and send.', 300]]) for (let i = 0; i < n; i++) await db.query(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, error, meta, created_at, next_attempt_at, attempts, kind) values ($1,'sms','+15555550123','+15555550123','Made up','Made up','failed',$2,'{}', now() - make_interval(mins => $3), null, 3, null)`, [n === 3 ? agencies[0].id : box.id, error, ago]); });
  const words = { must_read: true, staff: [], starts_on: plus(0), ends_on: plus(20) };
  await part('announcements', async () => {
    const a = await call('/api/console/announcements', { ...words, kind: 'action', title: 'New reason codes for denied claims', text: 'From January 11, a denied claim asks for a reason from the new list.\n\nNothing changes for claims that were sent before.', act_by: plus(13), link: 'https://example.org/reason-codes', link_label: 'Open the list', audience: { to: 'named', agencies: [agencies[0].id] } }); if (a?.id) await call(`/api/console/announcements/${a.id}/send`, {});
    await call('/api/console/announcements', { ...words, kind: 'planned', title: 'Planned work on Sunday evening', text: 'SupportSync may be away for ten minutes between 10 and 11 PM.', must_read: false, audience: { to: 'all' } });
    const b = await call('/api/console/announcements', { ...words, kind: 'news', title: 'The member page has a new look', text: 'Everything is where it was.', must_read: false, audience: { to: 'all' } }); if (b?.id) await call(`/api/console/announcements/${b.id}/send`, {}, 'POST', 'supervisor');
  });
  await part('playbooks', async () => { const l = await call('/api/console/playbooks'); for (const [i, p] of (l?.playbooks ?? []).filter((x) => x.for !== 'operator').slice(0, 3).entries()) await call(`/api/console/playbooks/${p.id}/start`, { agency_id: p.for === 'agency' ? box.id : null, lead_id: me, started_on: plus(-6 * i) }); });
  await part('cover', async () => { await call('/api/console/team/away', { user_id: second, cover_id: me, from_on: plus(0), to_on: plus(9) }); });
  await part('proof', async () => { await call('/api/console/proof', { kind: 'insurance', title: 'Cyber insurance 2027', owner_id: me, share: 'agreement', giver_id: me }); await call('/api/console/proof', { kind: 'policy', title: 'Incident response policy', owner_id: second, share: 'open', giver_id: me }); });
  await part('states', async () => { await call('/api/console/states'); await call('/api/console/today'); });
  await part('packs', async () => { for (const a of agencies.slice(1)) await call(`/api/console/agencies/${a.id}/drift/check`, {}); });
  console.log('test copy: console filled');
}
