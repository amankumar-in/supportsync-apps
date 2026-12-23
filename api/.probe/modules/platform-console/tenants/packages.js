// Packages: a named, versioned list of modules. Editing a package makes a new version; agencies keep the version they have
// until someone moves them. No prices are kept here: they are on the signed order.
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { addDays, dayIn } from '../../../lib/agency-date.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { slug } from '../../../platform/registry.js';
import { consoleAudit } from '../access.js';
import { endingOf, hasRecords, lostModules, runEndings } from '../endings.js';
import { assertFloorKept, catalogEntry, entitlementsOf, grantsForPackage, MODULE_CATALOG, NEVER_GATED } from '../entitlements.js';
import { loadAgency } from '../tenant-info.js';
registerDdl(`create table if not exists pc_package (key text not null, version integer not null, name text not null, description text, modules text[] not null, active boolean not null default true, created_at timestamptz not null, created_by_name text, primary key (key, version))`);
/** Everything the platform has. It exists before anyone defines a package, so the first agency can be created. */
const FULL = { key: 'full', version: 1, name: 'Full platform', description: null, modules: MODULE_CATALOG.filter((m) => m.scope === 'tenant').map((m) => m.key), active: true, created_at: null, created_by_name: null };
export async function listPackages() {
    const rows = await query(`select distinct on (key) * from pc_package order by key, version desc`);
    const all = rows.some((r) => r.key === 'full') ? rows : [FULL, ...rows];
    const used = await query(`select settings->'entitlements'->>'packageKey' as key, count(*)::int as n from agency where settings->'entitlements'->>'packageKey' is not null group by 1`);
    return all.map((p) => ({ ...p, agencies: used.find((u) => u.key === p.key)?.n ?? 0 })).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}
export async function getPackage(key) {
    const found = (await listPackages()).find((p) => p.key === key);
    if (!found)
        throw notFound('Package');
    return found;
}
export async function savePackage(key, input, operator) {
    if (!input.name.trim())
        throw badRequest('Name is required.');
    const modules = [...new Set([...NEVER_GATED, ...input.modules])];
    const unknown = modules.filter((m) => !catalogEntry(m));
    if (unknown.length)
        throw badRequest(`Unknown module: ${unknown.join(', ')}.`);
    assertFloorKept(modules);
    const existing = key ? await getPackage(key) : null;
    const id = key ?? slug(input.name);
    if (!key && (await listPackages()).some((p) => p.key === id))
        throw badRequest('A package with this name already exists.');
    const version = existing ? existing.version + 1 : 1;
    await query(`insert into pc_package (key, version, name, description, modules, active, created_at, created_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [id, version, input.name.trim(), input.description?.trim() || null, modules, input.active !== false, now(), operator.user.name]);
    await consoleAudit(operator, { action: 'package.save', area: 'entitlements', target: id, summary: `Package "${input.name.trim()}" saved as version ${version}.`, before: existing?.modules, after: modules });
    return { key: id, version };
}
/** What an agency would hold with a package: the package's modules, and every module it had or has records of kept as ended, so that nothing on file disappears. */
/** The last day of what a change takes away: the day before it starts, and today when it starts at once. Never a day that has passed. */
const lastDay = (from, today) => (from > today ? addDays(from, -1) : today);
async function compose(agency, input) {
    const pack = await getPackage(input.packageKey);
    const before = entitlementsOf(agency, dayIn(agency.timezone));
    const after = grantsForPackage({ packageKey: pack.key, version: String(pack.version), modules: pack.modules.filter((m) => catalogEntry(m)?.scope === 'tenant'), from: input.from, to: input.to ?? null, orderRef: input.orderRef ?? null });
    for (const m of MODULE_CATALOG) {
        if (m.neverGated || after.modules[m.key]?.on)
            continue;
        const was = before?.modules[m.key];
        if (m.scope !== 'tenant') {
            if (was)
                after.modules[m.key] = was;
            continue;
        }
        if (was && !was.on && was.to)
            after.modules[m.key] = was;
        else if (was?.on || (await hasRecords(agency.id, m.key)))
            after.modules[m.key] = { on: false, to: lastDay(input.from, dayIn(agency.timezone)), source: 'package', packageVersion: String(pack.version) };
    }
    return { pack, before, after };
}
/** What a change would add and take away, with the open work of each module that ends. Shown before anybody confirms. */
export async function previewPackage(agencyId, input) {
    const agency = await loadAgency(agencyId);
    const today = dayIn(agency.timezone);
    const from = input.from || today;
    const { before, after } = await compose(agency, { packageKey: input.packageKey, from });
    return { from, last_day: lastDay(from, today), gained: before ? MODULE_CATALOG.filter((m) => m.scope === 'tenant' && !m.neverGated && after.modules[m.key]?.on && !before.modules[m.key]?.on).map((m) => m.name) : [], lost: await Promise.all(lostModules(before, after).map((m) => endingOf(agencyId, m))) };
}
async function save(agencyId, e) { await query(`update agency set settings = jsonb_set(settings, '{entitlements}', $2::jsonb), updated_at = $3 where id = $1`, [agencyId, JSON.stringify(e), now()]); }
/** The administrators and the privacy officer hear of a change that takes something away before it takes effect. */
async function tell(agencyId, title, body) { const people = await query(`select distinct m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key in ('agency_admin', 'privacy_officer')`, [agencyId]); const { notifyMany } = await import('../../messaging/notify.js'); await notifyMany(agencyId, people.map((p) => p.user_id), { kind: 'warning', title, body, link: '/setup/package' }); }
export async function assignPackage(agencyId, input, operator) {
    const agency = await loadAgency(agencyId);
    const raw = agency.settings.entitlements;
    if (raw && !input.reason?.trim())
        throw badRequest('Reason is required.');
    const today = dayIn(agency.timezone);
    const from = input.from || today;
    if (input.to && input.to < from)
        throw badRequest('The end date must be after the start date.');
    if (input.to && input.to < today)
        throw badRequest('The end date has passed.');
    const { pack, before, after } = await compose(agency, { ...input, from });
    const later = Boolean(raw) && from > today;
    const lost = lostModules(before, after).map((m) => catalogEntry(m).name);
    if ((lost.length || input.to) && !input.reason?.trim())
        throw badRequest('Reason is required when a module ends.');
    await save(agencyId, later ? { ...before, next: { ...after, from } } : after);
    await consoleAudit(operator, { action: later ? 'package.schedule' : 'package.assign', area: 'entitlements', agencyId, summary: `${agency.name} ${later ? `gets the package "${pack.name}" (version ${pack.version}) on ${from}` : `was given the package "${pack.name}" (version ${pack.version})`}.`, before: before ? { package: before.packageKey, version: before.packageVersion } : null, after: { package: pack.key, version: pack.version, from, to: input.to ?? null, ends: lost }, reason: input.reason ?? null, agencySummary: later ? `Your package changes to ${pack.name} on ${from}.` : `Your package is now ${pack.name}.` });
    if (raw && (later || lost.length))
        await tell(agencyId, later ? 'Your package changes soon' : 'Your package changed', `${pack.name}, from ${usDate(from)}.${lost.length ? ` Ends on ${usDate(lastDay(from, today))}: ${lost.join(', ')}. Records stay readable.` : ''}`);
    if (!later)
        await runEndings(agencyId);
}
const usDate = (iso) => `${iso.slice(5, 7)}/${iso.slice(8)}/${iso.slice(0, 4)}`;
export async function cancelScheduled(agencyId, operator) { const agency = await loadAgency(agencyId); const raw = agency.settings.entitlements; if (!raw?.next)
    throw badRequest('No change is scheduled.'); const { next: _n, ...rest } = raw; await save(agencyId, rest); await consoleAudit(operator, { action: 'package.unschedule', area: 'entitlements', agencyId, summary: `The scheduled package change of ${agency.name} was canceled.`, agencySummary: 'The scheduled change of your package was canceled.' }); await tell(agencyId, 'Your package does not change', 'The change that was planned is canceled.'); }
/** One module for one agency outside its package, for a pilot or an exception. */
export async function grantModule(agencyId, key, input, operator) {
    const agency = await loadAgency(agencyId);
    const entry = catalogEntry(key);
    if (!entry)
        throw notFound('Module');
    if (entry.neverGated)
        throw badRequest(`${entry.name} is in every package and cannot be changed.`);
    if ((!input.on || input.to) && !input.reason?.trim())
        throw badRequest('Reason is required when a module ends.');
    if (!input.orderRef?.trim() && !input.reason?.trim())
        throw badRequest('Order reference or reason is required.');
    const raw = agency.settings.entitlements;
    if (!raw)
        throw badRequest('Assign a package first.');
    const today = dayIn(agency.timezone);
    const from = input.from || today;
    if (input.to && input.to < from)
        throw badRequest('The end date must be after the start date.');
    if (input.on && input.to && input.to < today)
        throw badRequest('The end date has passed.');
    const grant = input.on ? { on: true, from, to: input.to ?? null, orderRef: input.orderRef ?? null, reason: input.reason ?? null, source: 'manual' } : { on: false, to: today, orderRef: input.orderRef ?? null, reason: input.reason ?? null, source: 'manual' };
    const before = raw.modules[key] ?? null;
    await save(agencyId, { ...raw, modules: { ...raw.modules, [key]: grant }, ...(raw.next ? { next: { ...raw.next, modules: { ...raw.next.modules, [key]: grant } } } : {}) });
    await consoleAudit(operator, { action: input.on ? 'module.grant' : 'module.end', area: 'entitlements', agencyId, target: key, summary: `${agency.name}: ${entry.name} ${input.on ? 'added' : 'ended'}.`, before, after: grant, reason: input.reason ?? input.orderRef ?? null, agencySummary: `${entry.name} was ${input.on ? 'added to' : 'taken out of'} your package.` });
    if (!input.on)
        await tell(agencyId, `${entry.name} ended`, 'Its records stay readable.');
    await runEndings(agencyId);
}
/** Two versions side by side: what the newer one adds and drops. */
export async function comparePackages(key, a, b) { const rows = await query(`select version, modules from pc_package where key = $1 and version = any($2::int[])`, [key, [a, b]]); const of = (v) => rows.find((r) => r.version === v)?.modules ?? (key === FULL.key && v === FULL.version ? FULL.modules : null); const x = of(a); const y = of(b); if (!x || !y)
    throw notFound('Version'); const name = (k) => catalogEntry(k)?.name ?? k; return { added: y.filter((m) => !x.includes(m)).map(name), removed: x.filter((m) => !y.includes(m)).map(name) }; }
export const packageVersions = (key) => query(`select version, name, modules, created_at, created_by_name from pc_package where key = $1 order by version desc`, [key]);
