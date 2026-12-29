// What a change of setup says in words: one line for each thing that differs, with the names people see and no stored code. The shape is that of the history of records.
import { translationNames } from './translations.js';
import { count, usDay } from '../../lib/words.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { resolveObject } from '../../platform/engine.js';
import { permissionCatalog } from '../../platform/permissions.js';
import { wordsOf, type ChangeLine } from '../../platform/readable.js';
import { getObject, getPicklist } from '../../platform/registry.js';
import { sameState, type SetupState } from '../../platform/setup-history.js';
import type { PicklistOption, SectionDef } from '../../platform/types.js';
import { type Address, addressLine } from './brand.js';
import { listName } from './picklists.js';

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || (isBag(v) && !Object.keys(v).length);
const short = (t: string) => (t.length > 200 ? `${t.slice(0, 199).trimEnd()}…` : t);
const say = (v: unknown): string | null => {
  if (empty(v)) return null; if (typeof v === 'boolean') return v ? 'Yes' : 'No'; if (typeof v === 'number') return String(v); if (Array.isArray(v)) { const all = v.map((x) => (isBag(x) ? named(x) : say(x))); return all.every(Boolean) ? short(all.join(', ')) : count(v.length, 'entry', 'entries'); } if (isBag(v)) return named(v);
  const t = String(v); if (isUuid(t)) return null; if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return usDay(t); if (t === '(secret)') return 'Hidden'; if (t === '(secret, changed)') return 'Hidden, changed'; return short(/^[a-z]+(_[a-z0-9]+)+$/.test(t) ? wordsOf(t) : t);
};
const named = (v: Bag): string | null => { for (const k of ['label', 'name', 'title', 'subject']) if (typeof v[k] === 'string' && v[k]) return v[k]; return null; };

/** Any two states: each answer that differs, one level into what holds others. */
export function plainLines(before: Bag | null, after: Bag | null, label: (key: string) => string = wordsOf): ChangeLine[] {
  const [a, b] = [before ?? {}, after ?? {}];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !sameState(a[k], b[k]) && !(empty(a[k]) && empty(b[k])) && !/^(id|key|version|hash|updated_at|updated_by)$/.test(k)).flatMap((k): ChangeLine[] => {
    const [x, y] = [a[k], b[k]]; if (isBag(x) || isBag(y)) { const inner = plainLines(isBag(x) ? x : null, isBag(y) ? y : null).map((l) => (l.from === null && l.to === null ? `${l.label} changed` : l.from === null ? `${l.label}: ${l.to}` : `${l.label}: ${l.from} to ${l.to ?? 'empty'}`)); return inner.length ? [{ field: k, label: label(k), from: null, to: null, inside: inner.length > 12 ? [...inner.slice(0, 12), `${inner.length - 12} more`] : inner }] : []; }
    if (Array.isArray(x) || Array.isArray(y)) { const keyOf = (v: unknown) => (isBag(v) ? String(v.id ?? v.key ?? v.value ?? named(v) ?? JSON.stringify(v)) : String(v)); const [p, q] = [(x as unknown[] | null) ?? [], (y as unknown[] | null) ?? []]; const [was, is] = [new Map(p.map((v) => [keyOf(v), v])), new Map(q.map((v) => [keyOf(v), v]))]; const word = (v: unknown) => say(v) ?? 'an entry';
      const inside = [...[...is].filter(([i]) => !was.has(i)).map(([, v]) => `Added ${word(v)}`), ...[...was].filter(([i]) => !is.has(i)).map(([, v]) => `Removed ${word(v)}`), ...[...is].filter(([i, v]) => was.has(i) && !sameState(was.get(i), v)).map(([, v]) => `Changed ${word(v)}`)]; return [{ field: k, label: label(k), from: null, to: null, inside: inside.length ? inside.slice(0, 20) : ['Order changed'] }]; }
    return [{ field: k, label: label(k), from: say(x), to: say(y) }];
  });
}

// ---------- Fields ----------
const SETTING: Record<string, string> = { default: 'Default', visibleWhen: 'Shown only when', placeholder: 'Example in the empty field', unique: 'Values must be unique', maxLength: 'Maximum length', min: 'Lowest', max: 'Highest', decimals: 'Decimals', pattern: 'Format', dates: 'Allowed days', after: 'Not before', picklist: 'Picklist', ref: 'Linked to', dependsOn: 'Depends on', access: 'Access by role', formula: 'Formula', rollup: 'Total of linked records', numbering: 'Numbering', display: 'Shown as', help: 'Help text', sensitive: 'Sensitive', required: 'Required', label: 'Label', type: 'Type', section: 'Section', active: 'Active', shown: 'Active' };
const VALUE: Record<string, string> = { not_future: 'Today or earlier', not_past: 'Today or later', $today: 'Today', $now: 'Now', $me: 'The person who adds the record', rating: 'Stars', duration: 'Hours and minutes', textarea: 'Text area', multipicklist: 'Picklist (multi-select)', picklist: 'Picklist', boolean: 'Checkbox', user: 'User', datetime: 'Date/time', url: 'URL', autonumber: 'Auto number' };
const OP: Record<string, string> = { count: 'Number of', sum: 'Sum of', avg: 'Average of', min: 'Lowest', max: 'Highest' };
async function fieldLines(ctx: Ctx, item: string, before: Bag | null, after: Bag | null): Promise<ChangeLine[]> {
  const object = await resolveObject(ctx.agency.id, item.slice(0, item.indexOf('.'))); const fieldName = (k: unknown) => object.fieldMap.get(String(k))?.label ?? 'a deleted field'; const roles = new Map((await query<{ key: string; name: string }>(`select key, name from role where agency_id = $1`, [ctx.agency.id])).map((r) => [r.key, r.name]));
  const flat = (s: Bag | null): Bag | null => { if (!s) return null; const { config, settings, position: _p, ...rest } = s; return { ...rest, ...((config ?? settings ?? {}) as Bag), ...(config && isBag(config) ? { required: Boolean(config.required) } : {}) }; };
  const word = async (k: string, v: unknown): Promise<string | null> => {
    if (empty(v)) return null; if (k === 'picklist') return listName(ctx.agency.id, String(v)); if (k === 'ref') return getObject(String(v))?.plural ?? null; if (k === 'after') return fieldName(v); if (k === 'section') return object.sections.find((s) => s.key === v)?.label ?? null; if (k === 'type') return VALUE[String(v)] ?? wordsOf(String(v));
    if (k === 'dependsOn') return fieldName((v as Bag).field); if (k === 'numbering') return `${String((v as Bag).prefix ?? '')}${'0'.repeat(Math.max(Number((v as Bag).digits ?? 4) - 1, 0))}1`;
    if (k === 'rollup') { const r = v as Bag; const from = getObject(String(r.object)); return `${OP[String(r.op)] ?? ''} ${r.of ? `${from?.fields.find((f) => f.key === r.of)?.label ?? 'a field'}, ` : ''}${from?.plural ?? ''}`.trim(); }
    // A formula is kept by field key; the names stand in it.
    if (k === 'formula') return String(v).replace(/\[([^\]]+)\]/g, (all, key: string) => (object.fieldMap.has(key) ? `[${fieldName(key)}]` : all)); return VALUE[String(v)] ?? say(v);
  };
  const [a, b] = [flat(before), flat(after)]; const out: ChangeLine[] = [];
  for (const l of plainLines(a, b, (k) => SETTING[k] ?? wordsOf(k))) {
    if (l.field === 'access') { const [x, y] = [(a?.access ?? {}) as Bag, (b?.access ?? {}) as Bag]; const as = (v: unknown) => (v === 'hidden' ? 'hidden' : v === 'read' ? 'view only' : 'can edit'); out.push({ ...l, inside: [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((r) => x[r] !== y[r]).map((r) => `${roles.get(r) ?? 'A deleted role'}: ${as(x[r])} to ${as(y[r])}`) }); continue; }
    const [from, to] = [await word(l.field, a?.[l.field]), await word(l.field, b?.[l.field])]; if (from === null && to === null) continue;
    out.push(l.field === 'dependsOn' && from === to ? { ...l, from: null, to: null, inside: [`Changed dependent values of ${to}`] } : { field: l.field, label: l.label, from: typeof a?.[l.field] === 'boolean' || typeof b?.[l.field] === 'boolean' ? from ?? 'No' : from, to: typeof a?.[l.field] === 'boolean' || typeof b?.[l.field] === 'boolean' ? to ?? 'No' : to });
  }
  return out;
}

// ---------- Pages and lists ----------
async function layoutLines(ctx: Ctx, item: string, before: Bag | null, after: Bag | null): Promise<ChangeLine[]> {
  const object = await resolveObject(ctx.agency.id, item); const name = (k: string) => object.fieldMap.get(k)?.label ?? getObject(item)?.fields.find((f) => f.key === k)?.label ?? 'A deleted field'; const of = (s: Bag | null) => (s?.sections as SectionDef[] | undefined) ?? object.base.sections; const [a, b] = [of(before), of(after)]; const inside: string[] = []; const at = (s: SectionDef[]) => new Map(s.flatMap((x) => x.fields.map((f) => [f, x] as const)));
  const old = new Map(a.map((s) => [s.key, s])); const next = new Map(b.map((s) => [s.key, s])); const [was, is] = [at(a), at(b)];
  for (const s of b) { const o = old.get(s.key); if (!o) { inside.push(`Added section ${s.label}`); continue; } if (o.label !== s.label) inside.push(`Renamed section ${o.label} to ${s.label}`); if ((o.columns ?? 2) !== (s.columns ?? 2)) inside.push(`${s.label}: ${count(o.columns ?? 2, 'column')} to ${s.columns ?? 2}`); if (Boolean(o.collapsed) !== Boolean(s.collapsed)) inside.push(`${s.label}: ${s.collapsed ? 'starts closed' : 'starts open'}`); }
  for (const s of a) if (!next.has(s.key)) inside.push(`Removed section ${s.label}`);
  for (const [f, s] of is) { const o = was.get(f); if (!o) inside.push(`Added ${name(f)} to ${s.label}`); else if (o.key !== s.key) inside.push(`Moved ${name(f)} from ${o.label} to ${s.label}`); } for (const f of was.keys()) if (!is.has(f)) inside.push(`Removed ${name(f)} from the page`);
  for (const [k, on, off] of [['required', 'required', 'optional'], ['locked', 'read-only', 'open to changes']] as const) { const [x, y] = [a, b].map((l) => new Set(l.flatMap((s) => s[k] ?? []))) as [Set<string>, Set<string>]; for (const f of new Set([...x, ...y])) if (is.has(f) && x.has(f) !== y.has(f)) inside.push(`${name(f)} is now ${y.has(f) ? on : off}`); }
  if (!inside.length) inside.push('Order changed'); return [{ field: 'sections', label: 'Page', from: null, to: null, inside: inside.slice(0, 40) }];
}
async function typeLines(ctx: Ctx, item: string, before: Bag | null, after: Bag | null): Promise<ChangeLine[]> {
  const object = await resolveObject(ctx.agency.id, item); const cols = (s: Bag | null) => ((s?.listColumns as string[] | undefined) ?? object.base.listColumns).map((k) => object.fieldMap.get(k)?.label ?? wordsOf(k)).join(', '); const text = (s: Bag | null, k: 'label' | 'plural') => String(s?.[k] ?? object.base[k]);
  return [{ field: 'label', label: 'Singular label', from: text(before, 'label'), to: text(after, 'label') }, { field: 'plural', label: 'Plural label', from: text(before, 'plural'), to: text(after, 'plural') }, { field: 'listColumns', label: 'List columns', from: cols(before), to: cols(after) }].filter((l) => l.from !== l.to);
}
function listLines(key: string, before: Bag | null, after: Bag | null): ChangeLine[] {
  const of = (s: Bag | null) => (s?.options as PicklistOption[] | undefined) ?? getPicklist(key)?.options ?? []; const [a, b] = [of(before), of(after)]; const old = new Map(a.map((o) => [o.value, o])); const inside: string[] = [];
  for (const o of b) { const w = old.get(o.value); if (!w) { inside.push(`Added ${o.label}`); continue; } if (w.label !== o.label) inside.push(`Renamed ${w.label} to ${o.label}`); if ((w.active !== false) !== (o.active !== false)) inside.push(`${o.active === false ? 'Deactivated' : 'Activated'} ${o.label}`); if ((w.color ?? '') !== (o.color ?? '')) inside.push(`Changed the color of ${o.label}`); const { label: _a, active: _b, color: _c, ...x } = w; const { label: _d, active: _e, color: _f, ...y } = o; if (!sameState([w.start_date ?? null, w.end_date ?? null], [o.start_date ?? null, o.end_date ?? null])) inside.push(`${o.label}: ${o.start_date && o.end_date ? `${usDay(o.start_date)} to ${usDay(o.end_date)}` : o.start_date ? `starts ${usDay(o.start_date)}` : o.end_date ? `ends ${usDay(o.end_date)}` : 'dates removed'}`); if (!sameState({ ...x, start_date: null, end_date: null }, { ...y, start_date: null, end_date: null })) inside.push(`Changed the rules of ${o.label}`); }
  const still = new Set(b.map((o) => o.value)); for (const o of a) if (!still.has(o.value)) inside.push(`Removed ${o.label}`); if (!inside.length) inside.push('Order changed'); return [{ field: 'options', label: 'Values', from: null, to: null, inside: inside.slice(0, 40) }];
}
async function roleLines(before: Bag | null, after: Bag | null): Promise<ChangeLine[]> {
  const { objects, special, recordAccess } = permissionCatalog(); const access = (v: unknown) => recordAccess.find((r) => r.key === v)?.label ?? null; const name = (p: string) => { const s = special.find((x) => x.key === p); if (s) return s.label; const at = p.lastIndexOf('.'); const o = objects.find((x) => x.key === p.slice(0, at)); return o ? `${wordsOf(p.slice(at + 1))} ${o.label.toLowerCase()}` : wordsOf(p.replaceAll('.', '_')); };
  const [a, b] = [(before?.permissions ?? []) as string[], (after?.permissions ?? []) as string[]]; const added = b.filter((p) => !a.includes(p)); const removed = a.filter((p) => !b.includes(p)); const out = plainLines(before && { name: before.name, description: before.description }, after && { name: after.name, description: after.description });
  if (before?.record_access !== after?.record_access) out.push({ field: 'record_access', label: 'Record access', from: access(before?.record_access), to: access(after?.record_access) }); if (added.length || removed.length) out.push({ field: 'permissions', label: 'Permissions', from: null, to: null, inside: [...added.map((p) => `Added: ${name(p)}`), ...removed.map((p) => `Removed: ${name(p)}`)] }); return out;
}
const AGENCY: Record<string, string> = { name: 'Name', legal_name: 'Legal name', npi: 'NPI', tax_id: 'Tax ID', timezone: 'Time zone', phone: 'Phone', fax: 'Fax', website: 'Website', address_line: 'Address', mailing_line: 'Mailing address', appName: 'Name in the menu', logoUrl: 'Logo', logoNamed: 'The logo shows our name', primaryColor: 'Brand color', printLogo: 'Logo on paper', printHeader: 'Line under the name', printFooter: 'Footer on paper', secondColor: 'Second color', iconUrl: 'Browser icon', signInUrl: 'Sign-in picture', emailHeader: 'Line under the name in emails' };
const PICTURES: Record<string, string> = { logoUrl: 'logo', iconUrl: 'icon', signInUrl: 'picture' };
/** The profile as one level, so that each line names one thing. A logo is a picture: the history says that it changed. */
const flatAgency = (s: Bag | null): Bag | null => { if (!s) return null; const { branding, settings, address, ...rest } = s; const { contact, ...other } = (settings ?? {}) as Bag; const { mailing, ...reach } = (contact ?? {}) as Bag; return { ...rest, ...(address === undefined ? {} : { address_line: addressLine(address as Address) }), ...(isBag(branding) ? branding : {}), ...reach, ...(mailing === undefined ? {} : { mailing_line: addressLine(mailing as Address) }), ...other }; };

const PLACE_WORDS: Record<string, string> = { site_id: 'Site', county: 'County', payer_ids: 'Payers', user_ids: 'Staff', payer_id: 'Payer', logo_url: 'Logo', line: 'Line under the name', claim_type: 'Claim type', payer_order: 'Payer order', source: 'Value', fixed: 'Text', qualifier: 'ID type', needed: 'Required', from: 'First day of service', to: 'Last day of service' };
/** Payers and staff of a site, letterheads and claim boxes: ids become names. */
async function billingLines(before: SetupState, after: SetupState): Promise<ChangeLine[]> {
  const ids = [before, after].flatMap((s) => (s ? [s.site_id, s.payer_id, ...((s.payer_ids as string[] | undefined) ?? [])] : [])).filter((x): x is string => typeof x === 'string'); const users = [before, after].flatMap((s) => (s?.user_ids as string[] | undefined) ?? []);
  const names = new Map([...(ids.length ? await query<{ id: string; name: string }>(`select id::text, name from o_site where id = any($1::uuid[]) union all select id::text, name from o_payer where id = any($1::uuid[])`, [ids]) : []), ...(users.length ? await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [users]) : [])].map((x) => [x.id, x.name]));
  const gone = 'A deleted entry'; const say = (s: SetupState) => s && Object.fromEntries(Object.entries(s).map(([k, v]) => [k, ['site_id', 'payer_id'].includes(k) ? v && (names.get(String(v)) ?? gone) : ['payer_ids', 'user_ids'].includes(k) ? (v as string[]).map((id) => names.get(id) ?? gone) : k === 'county' && v ? wordsOf(String(v)) : k === 'claim_type' ? (v === 'professional' ? 'Professional (CMS-1500)' : 'Institutional (UB-04)') : v]));
  return plainLines(say(before), say(after), (k) => PLACE_WORDS[k] ?? wordsOf(k)).map((l) => (l.field === 'logo_url' ? { ...l, from: l.from && 'Earlier logo', to: l.to && 'New logo' } : l));
}
/** The change of one setup item in words. */
export async function changeWords(ctx: Ctx, kind: string, item: string, before: SetupState, after: SetupState): Promise<ChangeLine[]> {
  // A record type that this version no longer has is still readable.
  if (['field', 'record_layout', 'record_type'].includes(kind) && !getObject(kind === 'field' ? item.slice(0, item.indexOf('.')) : item)) return plainLines(before, after);
  if (kind === 'field') return fieldLines(ctx, item, before, after); if (kind === 'record_layout') return layoutLines(ctx, item, before, after); if (kind === 'record_type') return typeLines(ctx, item, before, after); if (kind === 'picklist') return listLines(item, before, after); if (kind === 'role') return roleLines(before, after);
  if (kind === 'team') { const people = (s: Bag | null) => (Array.isArray(s?.people) ? s.people as string[] : []); const ids = [before?.lead_user_id, after?.lead_user_id, ...people(before), ...people(after)].filter(Boolean); const who = new Map((ids.length ? await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1)`, [ids]) : []).map((u) => [u.id, u.name])); const named = (s: Bag | null) => s && { ...s, ...(s.people ? { people: people(s).map((id) => who.get(id) ?? 'A person who left') } : {}) }; const out = plainLines(named(before), named(after)); return out.map((l) => (l.field === 'lead_user_id' ? { ...l, label: 'Lead', from: who.get(String(before?.lead_user_id)) ?? null, to: who.get(String(after?.lead_user_id)) ?? null } : l)); }
  if (['place_limit', 'letterhead', 'claim_box'].includes(kind)) return billingLines(before, after);
  if (kind === 'names') return plainLines(before, after, (k) => (k === 'one' ? 'Singular name' : 'Plural name'));
  if (kind === 'translation') { const names = await translationNames(ctx); return plainLines(before, after, (k) => names.get(k) ?? 'A label no longer in use'); }
  if (kind === 'agency') return plainLines(flatAgency(before), flatAgency(after), (k) => AGENCY[k] ?? wordsOf(k)).map((l) => (PICTURES[l.field] ? { ...l, from: l.from ? `Earlier ${PICTURES[l.field]}` : null, to: l.to ? `New ${PICTURES[l.field]}` : null } : l));
  return plainLines(before, after);
}
/** Words of a template, or a whole paragraph: the list only says that they changed, and the change itself shows them. */
const longText = (v: string | null) => Boolean(v && (v.length > 60 || /\{\{|\n|^#/.test(v)));
/** One short line for the list. */
export const lineWords = (l: ChangeLine): string => {
  if (l.inside?.length) return l.inside.length > 2 || longText(l.inside[0]!) ? `${l.label}: ${count(l.inside.length, 'change')}` : `${l.label}: ${l.inside.join(', ')}`;
  if (longText(l.from) || longText(l.to)) return `${l.label} changed`;
  return l.from === null ? `${l.label}: ${l.to ?? 'empty'}` : `${l.label}: ${l.from} to ${l.to ?? 'empty'}`;
};
