// One record of every type that can belong to a member, in every status, all for the same member. Made from the registry, so a new record type is in it by itself.
import type { FieldDef } from '../../src/platform/types.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function oneOfEach(sys: any, known: Record<string, string>, by: string, mark: string | ((object: string) => string)): Promise<{ all: Record<string, string[]>; failed: string[] }> {
  const { allObjects, getObject: find, getPicklist } = await import('../../src/platform/registry.js'); const getObject = (key: string) => find(key)!; const picklistFor = (key: string) => getPicklist(key)?.options; const { createRecord } = await import('../../src/platform/engine.js');
  const all: Record<string, string[]> = {}; const failed: string[] = []; const { dayIn } = await import('../../src/lib/agency-date.js'); const today = `${dayIn(sys.agency.timezone)}T12:00:00.000Z`; // The agency's day: in the evening the UTC day is already tomorrow.
  const FORMATS: Record<string, string> = { npi: '1234567893' };
  const ofMember = (key: string) => (getObject(key).fields as FieldDef[]).some((f) => f.type === 'lookup' && f.ref === 'member');
  const value = async (object: string, f: FieldDef, depth: number): Promise<unknown> => {
    if (f.type === 'lookup') return f.ref === 'member' ? known.member : f.ref ? await one(f.ref, depth + 1) : undefined;
    if (f.type === 'user') return by; if (f.type === 'date') return today.slice(0, 10); if (f.type === 'datetime') return today; if (f.type === 'time') return '09:00';
    if (f.type === 'number' || f.type === 'currency' || f.type === 'percent') return Math.max(1, f.min ?? 1); if (f.type === 'boolean') return undefined;
    if (f.type === 'picklist' || f.type === 'multipicklist') { const first = picklistFor(f.picklist!)?.[0]?.value; return f.type === 'picklist' ? first : first ? [first] : undefined; }
    if (f.unique && f.type === 'text' && !f.format) return `zztest-${crypto.randomUUID()}`.slice(0, f.maxLength ?? 200);
    if (['text', 'textarea', 'richtext'].includes(f.type) && !f.format) return `${ofMember(object) ? (typeof mark === 'string' ? mark : mark(object)) : 'ZZTEST'} ${f.key}`.slice(0, f.maxLength ?? 200); return FORMATS[f.format ?? ''];
  };
  const make = async (object: string, more: Record<string, unknown>, depth: number, every = false) => {
    const data: Record<string, unknown> = {}; for (const f of getObject(object).fields as FieldDef[]) {
      // Of a member with a case, everything belongs to it.
      // What names the member or a person is always filled in, the rest only where the record needs it.
      if (f.custom || f.type === 'autonumber' || !(every || f.required || f.type === 'user' || (f.type === 'lookup' && (f.ref === 'member' || (known.program && known.episode && typeof mark === 'function' && ['episode', 'program'].includes(f.ref ?? '')))) || (f.searchable && !f.unique))) continue; const v = await value(object, f, depth); if (v !== undefined) data[f.key] = v; }
    return (await createRecord(sys, object, { ...data, ...more }, { system: true, skipHooks: true })).id as string;
  };
  const one = async (object: string, depth = 0): Promise<string | undefined> => { if (known[object]) return known[object]; if (depth > 5) return undefined; known[object] = await make(object, {}, depth); return known[object]; };
  // An answered form needs one with questions, as every agency has.
  await (await import('../../src/modules/clinical/forms.js')).seedStandardForms({ ...sys, user: { ...sys.user, id: by } });
  const [form] = await (await import('../../src/db/client.js')).query<{ id: string; version: string }>(`select form_id as id, id as version from o_form_version where agency_id = $1 and deleted_at is null order by created_at limit 1`, [sys.agency.id]); if (!form) throw new Error('This agency has no published form'); Object.assign(known, { form_definition: form.id, form_version: form.version });
  // A directory listing belongs to at least one need.
  known.need_category ??= await make('need_category', {}, 0); known.resource ??= await make('resource', { needs: [known.need_category] }, 0);
  for (const { key } of allObjects()) {
    if (key === 'member' || !ofMember(key)) continue; const status = (getObject(key).fields as FieldDef[]).find((f) => ['status', 'stage'].includes(f.key) && f.type === 'picklist'); all[key] = known[key] ? [known[key]!] : [];
    for (const s of status ? picklistFor(status.picklist!)!.map((o: { value: string }) => ({ [status.key]: o.value })) : [{}]) await make(key, s, 0).then((id) => { all[key]!.push(id); known[key] ??= id; }).catch((e: Error & { fields?: unknown }) => { failed.push(`${key} ${JSON.stringify(s)}: ${e.message} ${JSON.stringify(e.fields ?? '')}`); });
    // And one with every field filled in, for the lists that show only what was sent, decided or finished.
    await make(key, {}, 0, true).catch((e: Error & { fields?: unknown }) => { failed.push(`${key} in full: ${e.message} ${JSON.stringify(e.fields ?? '')}`); });
  }
  // The same for the tables a module keeps for itself.
  const { query, queryAs } = await import('../../src/db/client.js'); const own = await query<{ t: string; cols: Array<{ n: string; k: string; must: boolean }> }>(`select c.table_name as t, json_agg(json_build_object('n', c.column_name, 'k', c.udt_name, 'must', c.is_nullable = 'NO' and c.column_default is null)) as cols
    from information_schema.columns c join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE' where c.table_schema = 'public' and c.table_name not like 'o\\_%' group by 1
    having bool_or(c.column_name = 'member_id') and bool_or(c.column_name = 'agency_id') order by 1`);
  const [workflow] = await query<{ id: string; version: string }>(`select definition_id as id, id as version from wf_definition_version where agency_id = $1 limit 1`, [sys.agency.id]); if (workflow) Object.assign(known, { definition: workflow.id, version: workflow.version });
  // A visit kept on a device belongs to a device, which names no member.
  known.device = (await query<{ id: string }>(`insert into offline_device (agency_id, user_id, name, token_hash, created_at, last_seen_at) values ($1, $2, 'ZZTEST', $3, $4, $4) returning id`, [sys.agency.id, by, crypto.randomUUID(), today]))[0]!.id;
  // The basis for sharing between two programs names both, in the order of their numbers.
  [known.program_a, known.program_b] = [await make('program', {}, 0), await make('program', {}, 0)].sort() as [string, string];
  // Whoever signs in to the member website has one account of their own.
  const reader = crypto.randomUUID(); await queryAs('test', `insert into "user" (id, name, email) values ($1, 'ZZTEST reader', $2)`, [reader, `${reader}@zztest.example`]);
  // Some of them hold details of a member and take them only encrypted (platform/sealed-tables.ts).
  const { alwaysSealed, sealedJson } = await import('../../src/platform/sealed-tables.js'); const { sealValue } = await import('../../src/db/tags.js'); const closed = alwaysSealed();
  // A column that is a file holds only the reference to it (platform/file-columns.ts).
  const { fileTables } = await import('../../src/platform/file-columns.js'); const { keepFile } = await import('../../src/platform/kept-files.js'); const { textFile } = await import('../../src/db/files.js'); const files = fileTables();
  for (const { t, cols } of own) {
    const fill = cols.flatMap(({ n, k, must }): Array<[string, unknown]> => {
      if (n === 'agency_id') return [[n, sys.agency.id]]; if (n === 'member_id') return [[n, known.member]]; if (t === 'portal_account' && n === 'user_id') return [[n, reader]]; if (['user_id', 'owner_id', 'created_by', 'made_by'].includes(n)) return [[n, by]]; const at = known[n.replace(/_id$/, '')]; if (k === 'uuid' && at) return [[n, at]];
      if (!must) return []; if (t === 'portal_note_hold' && n === 'reason') return [[n, 'danger']]; return [[n, k === 'uuid' ? crypto.randomUUID() : /^(int|float|numeric)/.test(k) ? 1 : k === 'bool' ? false : k === 'date' || k.startsWith('timestamp') ? today : k === 'jsonb' ? '{}' : k.startsWith('_') ? '{}' : k === 'bytea' ? Buffer.from('x') : `${typeof mark === 'string' ? mark : 'ZZTEST'} ${n}${/^id$|token|hash|ticket/.test(n) ? ` ${crypto.randomUUID()}` : ''}`]]; });
    for (const f of fill) if (typeof f[1] === 'string') { const is = files.get(t); if (is?.text?.includes(f[0])) f[1] = textFile(sys.agency.id, f[1]); else if (is?.bytes?.includes(f[0])) f[1] = await keepFile(sys.agency.id, Buffer.from(f[1])); else if (closed.get(t)?.text.includes(f[0])) f[1] = sealValue(sys.agency.id, f[1]); else if (closed.get(t)?.json.includes(f[0])) f[1] = sealedJson(sys.agency.id, JSON.parse(f[1])); }
    await query(`insert into "${t}" (${fill.map(([n]) => `"${n}"`).join(', ')}) values (${fill.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, fill.map(([, v]) => v)).then(([row]) => { const id = (row as { id?: unknown } | undefined)?.id; if (typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id)) known[t] ??= id; }).catch((e: Error) => { failed.push(`${t}: ${e.message}`); });
    if (t === 'video_visit' && known.video_visit) known.visit = known.video_visit; // The tables of a visit come after it.
  }
  delete known.visit; delete known.definition; delete known.version; delete known.device; delete known.program_a; delete known.program_b; return { all, failed };
}
