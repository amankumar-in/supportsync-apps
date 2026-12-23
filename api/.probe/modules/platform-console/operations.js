// Incidents, what the public status page says, release notes, and the evidence an auditor asks for.
// Precedents: Atlassian Statuspage (components, updates, history) and Intercom's product news (by what the customer has).
import { env } from '../../env.js';
import { measured } from './health.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit } from './access.js';
import { catalogEntry } from './entitlements.js';
import { holding } from './holdings.js';
registerDdl(`create table if not exists pc_incident (id uuid primary key default gen_random_uuid(), number text not null unique, title text not null, severity integer not null, state text not null default 'investigating', component text not null, everyone boolean not null default false, agencies uuid[] not null default '{}', public boolean not null default false, owner_id text not null, started_at timestamptz not null, resolved_at timestamptz, cause text, follow_up text, privacy_asked_at timestamptz, privacy_answer text, privacy_by_name text, made_by_name text not null)`, `create table if not exists pc_incident_update (id uuid primary key default gen_random_uuid(), incident_id uuid not null references pc_incident(id) on delete cascade, at timestamptz not null, by_name text not null, state text not null, text text not null, public boolean not null, told integer not null default 0)`, `create table if not exists pc_release_note (id uuid primary key default gen_random_uuid(), title text not null, text text not null, modules text[] not null default '{}', path text, state text not null default 'draft', published_at timestamptz, published_by_name text, made_by_name text not null, made_at timestamptz not null, updated_at timestamptz not null)`, `create table if not exists pc_note_seen (user_id text not null, agency_id uuid not null references agency(id) on delete cascade, at timestamptz not null, primary key (user_id, agency_id))`);
export const COMPONENTS = { app: 'Staff app', member_website: 'Member website', messages: 'Texts and email', connections: 'Payer and plan connections', files: 'Files and documents', assistant: 'Assistant' };
export const SEVERITY = { 1: 'Critical', 2: 'Major', 3: 'Minor' };
export const STATES = { investigating: 'Investigating', identified: 'Cause found', monitoring: 'Watching the fix', resolved: 'Resolved' };
/** Nothing about a person belongs in an incident: it goes to agencies and to a public page. */
function plain(...texts) { for (const t of texts)
    if (t && (/\b\d{3}-?\d{2}-?\d{4}\b/.test(t) || /\b9\d{7}[A-Z]\b/i.test(t) || /[^\s@]+@[^\s@]+\.[^\s@]+/.test(t)))
        throw badRequest('An incident holds no personal information. Take out the number or email address.'); }
export async function openIncident(o, i) {
    plain(i.title, i.text);
    if (!i.everyone && !i.agencies.length)
        throw badRequest('Choose the agencies, or everyone.');
    const at = now();
    if (i.started_at && new Date(i.started_at) > at)
        throw badRequest('The start is in the future.');
    const [n] = await query(`insert into pc_pack_setting (key, value, updated_at) values ('incident_number', '1', $1) on conflict (key) do update set value = to_jsonb((pc_pack_setting.value::text)::int + 1), updated_at = excluded.updated_at returning (value::text)::int as n`, [at]);
    const [made] = await query(`insert into pc_incident (number, title, severity, component, everyone, agencies, public, owner_id, started_at, made_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`, [`SI-${String(n.n).padStart(4, '0')}`, i.title.trim(), i.severity, i.component, i.everyone, i.everyone ? [] : i.agencies, i.public, o.user.id, i.started_at ?? at, o.user.name]);
    if (i.alert_id)
        await query(`update pc_alert set incident_id = $2, state = 'acknowledged', acked_by_name = coalesce(acked_by_name, $3), acked_at = coalesce(acked_at, $4) where id = $1`, [i.alert_id, made.id, o.user.name, at]);
    await consoleAudit(o, { action: 'incident.open', area: 'operations', target: made.id, summary: `Opened the incident "${i.title.trim()}".`, after: { severity: i.severity, component: i.component } });
    await updateIncident(o, made.id, { state: 'investigating', text: i.text, tell: true });
    return made.id;
}
/** An update is added, never changed. With `tell`, the administrators and privacy officers of the affected agencies hear it. */
export async function updateIncident(o, id, i) {
    plain(i.text, i.cause, i.follow_up);
    const [x] = await query(`select * from pc_incident where id = $1`, [id]);
    if (!x)
        throw notFound('Incident');
    if (x.state === 'resolved')
        throw badRequest('This incident is resolved. Open a new one.');
    if (i.state === 'resolved' && !i.cause?.trim())
        throw badRequest('Cause is required to resolve an incident.');
    if (i.state === 'resolved' && !x.privacy_answer)
        throw badRequest('Record first whether personal information was affected.');
    let told = 0;
    if (i.tell) {
        const { notifyMany } = await import('../messaging/notify.js');
        for (const a of await query(`select id from agency where status <> 'closed' and ($1 or id = any($2))`, [x.everyone, x.agencies])) {
            const people = await query(`select distinct m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key in ('agency_admin', 'privacy_officer')`, [a.id]);
            if (!people.length)
                continue;
            await notifyMany(a.id, people.map((p) => p.user_id), { kind: 'warning', title: `${COMPONENTS[x.component]}: ${STATES[i.state].toLowerCase()}`, body: i.text.trim(), link: '/status' });
            told += people.length;
        }
    }
    await query(`insert into pc_incident_update (incident_id, at, by_name, state, text, public, told) values ($1,$2,$3,$4,$5,$6,$7)`, [id, now(), o.user.name, i.state, i.text.trim(), x.public, told]);
    await query(`update pc_incident set state = $2, resolved_at = case when $2 = 'resolved' then $3::timestamptz end, cause = coalesce($4, cause), follow_up = coalesce($5, follow_up) where id = $1`, [id, i.state, now(), i.cause?.trim() || null, i.follow_up?.trim() || null]);
    await consoleAudit(o, { action: 'incident.update', area: 'operations', target: id, summary: `${x.number}: ${STATES[i.state]}. ${told} people told.` });
    return told;
}
/** Whether personal information was affected is asked for every incident, because it starts the clocks of the breach rules (45 CFR 164.410). */
export async function answerPrivacy(o, id, answer, note) { plain(note); const [x] = await query(`update pc_incident set privacy_answer = $2, privacy_by_name = $3, privacy_asked_at = $4 where id = $1 returning *`, [id, `${answer}: ${note.trim()}`, o.user.name, now()]); if (!x)
    throw notFound('Incident'); await consoleAudit(o, { action: 'incident.privacy', area: 'operations', target: id, summary: `${x.number}: personal information ${answer === 'yes' ? 'was' : 'was not'} affected.`, reason: note }); if (answer === 'yes') {
    const { notifyMany } = await import('../messaging/notify.js');
    for (const a of await query(`select id from agency where status <> 'closed' and ($1 or id = any($2))`, [x.everyone, x.agencies])) {
        const people = await query(`select distinct m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key in ('agency_admin', 'privacy_officer')`, [a.id]);
        await notifyMany(a.id, people.map((p) => p.user_id), { kind: 'warning', title: `Incident ${x.number} may have affected personal information`, body: 'Report it as a privacy incident in Compliance. SupportSync will contact you.', link: '/compliance' });
    }
} }
export async function listIncidents() { return { incidents: await query(`select i.*, u.name as owner, (select coalesce(jsonb_agg(a.name order by a.name), '[]') from agency a where a.id = any(i.agencies)) as names, (select coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'by_name', x.by_name, 'state', x.state, 'text', x.text, 'told', x.told) order by x.at desc), '[]') from pc_incident_update x where x.incident_id = i.id) as updates from pc_incident i left join "user" u on u.id = i.owner_id order by i.state = 'resolved', i.started_at desc limit 200`), components: COMPONENTS, severities: SEVERITY, states: STATES }; }
/** The parts that are offered now. Texts, email, payer connections and the assistant are named only while a real provider is connected: a simulator is not a service. */
async function offered() {
    const { adapterFor } = await import('../messaging/adapters.js');
    const { providerReady } = await import('../assistant/provider.js');
    const sms = Boolean(adapterFor('sms')?.live);
    const email = Boolean(adapterFor('email')?.live);
    const [t] = await query(`select exists (select 1 from portal_account where status = 'active') as website, exists (select 1 from o_claim_submission where deleted_at is null and transport not in ('simulator', 'manual') and sent_at is not null) as claims`);
    return { app: COMPONENTS.app, ...(t.website ? { member_website: COMPONENTS.member_website } : {}), files: COMPONENTS.files, ...(sms || email ? { messages: sms && email ? COMPONENTS.messages : sms ? 'Texts' : 'Email' } : {}), ...(env.ELIGIBILITY_TRANSPORT !== 'simulator' || t.claims ? { connections: COMPONENTS.connections } : {}), ...(providerReady() ? { assistant: COMPONENTS.assistant } : {}) };
}
/** What anybody may read: the parts, public incidents and their updates. No agency is named. A part's state is the open public incident about it, else an open alert, else what was measured
 *  (health.ts, measured); a part nobody could measure says so and is never called working. */
export async function publicStatus() {
    const rows = await query(`select i.*, (select coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'state', x.state, 'text', x.text) order by x.at desc), '[]') from pc_incident_update x where x.incident_id = i.id and x.public) as updates from pc_incident i where i.public and (i.state <> 'resolved' or i.resolved_at > $1) order by i.started_at desc limit 50`, [new Date(now().getTime() - 90 * 86_400_000)]);
    const open = rows.filter((r) => r.state !== 'resolved');
    const seen = await measured();
    const parts = { ...(await offered()), ...Object.fromEntries(open.map((r) => [r.component, COMPONENTS[r.component]])) };
    const [last] = await query(`select max(seen_at) as at from pc_beat`);
    return { at: now().toISOString(), checked_at: last?.at ?? null, components: Object.keys(COMPONENTS).filter((k) => parts[k]).map((key) => { const mine = open.filter((r) => r.component === key); return { key, name: parts[key], state: mine.some((r) => r.severity === 1) ? 'down' : mine.length ? 'trouble' : seen[key] ?? 'unknown' }; }), incidents: rows.map((r) => ({ number: r.number, title: r.title, component: COMPONENTS[r.component], state: STATES[r.state], open: r.state !== 'resolved', started_at: r.started_at, resolved_at: r.resolved_at, updates: r.updates.map((u) => ({ at: u.at, state: STATES[u.state], text: u.text })) })) };
}
// ---------- Release notes ----------
export const listNotes = () => query(`select * from pc_release_note order by state = 'published', coalesce(published_at, updated_at) desc limit 300`);
export async function saveNote(o, i) {
    for (const m of i.modules)
        if (!catalogEntry(m))
            throw badRequest('Choose modules from the list.');
    if (i.path && !/^\/[a-z0-9/_-]*(\?[a-z0-9=&_-]*)?$/i.test(i.path))
        throw badRequest('Page: enter an address of the app, such as /calendar.');
    const [old] = i.id ? await query(`select state from pc_release_note where id = $1`, [i.id]) : [];
    if (i.id && !old)
        throw notFound('Release note');
    const at = now();
    const publish = i.publish || old?.state === 'published';
    const v = [i.title.trim(), i.text.trim(), i.modules, i.path || null, publish ? 'published' : 'draft', at, o.user.name];
    const [r] = i.id ? await query(`update pc_release_note set title = $1, text = $2, modules = $3, path = $4, state = $5, updated_at = $6, published_at = case when $5 = 'published' then coalesce(published_at, $6) end, published_by_name = case when $5 = 'published' then coalesce(published_by_name, $7) end where id = $8 returning id`, [...v, i.id]) : await query(`insert into pc_release_note (title, text, modules, path, state, updated_at, made_by_name, made_at, published_at, published_by_name) values ($1,$2,$3,$4,$5,$6,$7,$6,case when $5 = 'published' then $6::timestamptz end,case when $5 = 'published' then $7 end) returning id`, v);
    await consoleAudit(o, { action: publish && old?.state !== 'published' ? 'note.publish' : 'note.save', area: 'operations', target: r.id, summary: `${publish && old?.state !== 'published' ? 'Published' : 'Saved'} the release note "${i.title.trim()}".` });
    return r.id;
}
/** The notes about what this agency has. A note about a module it does not hold is not shown: that would be promotion. */
export async function notesFor(agency, userId) {
    const [seen] = await query(`select at from pc_note_seen where user_id = $1 and agency_id = $2`, [userId, agency.id]);
    const rows = await query(`select id, title, text, modules, path, published_at from pc_release_note where state = 'published' order by published_at desc limit 200`);
    const mine = rows.filter((r) => !r.modules.length || r.modules.some((m) => holding(agency, m) === 'held'));
    return { notes: mine.map((r) => ({ id: r.id, title: r.title, text: r.text, path: r.path, published_at: r.published_at, modules: r.modules.filter((m) => holding(agency, m) === 'held').map((m) => catalogEntry(m).name), fresh: !seen || r.published_at > seen.at })), unread: mine.filter((r) => !seen || r.published_at > seen.at).length };
}
export const markNotesSeen = (agencyId, userId) => query(`insert into pc_note_seen (user_id, agency_id, at) values ($1,$2,$3) on conflict (user_id, agency_id) do update set at = excluded.at`, [userId, agencyId, now()]);
// ---------- Evidence ----------
/** Operators with their keys, and every change of a flag, off switch, sending or production switch, module or package, support access, in a period. */
export async function evidence(from, to, agencyId) {
    const people = await query(`select u.name, u.email, a.role, o.title, o.keys, o.ends_on::text from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id order by u.name`);
    const log = await query(`select p.at, p.user_name, p.area, p.action, a.name as agency, p.summary, p.reason, p.before, p.after, p.hash from pc_audit p left join agency a on a.id = p.agency_id where p.at >= $1::date and p.at < $2::date + 1 and ($3::uuid is null or p.agency_id = $3) and (p.area in ('entitlements', 'flags', 'switches', 'readiness', 'operators', 'support', 'subscriptions', 'usage') or p.action ~ '^(sending|switch|flag|module|package|closing|operator)') order by p.id`, [from, to, agencyId]);
    return { head: ['Kind', 'Date', 'Person', 'Area', 'Action', 'Agency', 'What', 'Reason', 'Before', 'After', 'Fingerprint'], rows: [...(agencyId ? [] : people.map((p) => ['Operator', '', p.name, p.role, '', '', `${p.title ?? ''} ${p.email}`.trim(), '', '', p.role === 'admin' ? 'Every permission' : (p.keys ?? []).join('; '), p.ends_on ? `Ends ${p.ends_on}` : ''])), ...log.map((l) => ['Change', l.at, l.user_name ?? 'SupportSync', l.area, l.action, l.agency ?? '', l.summary, l.reason ?? '', l.before ?? '', l.after ?? '', l.hash])] };
}
