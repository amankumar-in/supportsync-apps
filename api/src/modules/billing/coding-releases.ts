// A quarter of the national coding edits that the agency loads itself (BILL-036). The published file has far more pairs than an agency uses, so the browser reads it
// and sends the pairs of codes in the agency's service code library; the rest is counted. Rows are dated: a new release adds and ends rows, and an old date of service
// still meets the rule of its time.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { count } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { defineAction } from './access.js';
import { logBilling } from './store.js';

registerDdl(
  `create table if not exists coding_edit_own (agency_id uuid not null references agency(id) on delete cascade, code1 text not null, code2 text not null, effective_on date not null, deleted_on date, modifier_ok boolean not null, edition text not null, primary key (agency_id, code1, code2, effective_on))`,
  `create table if not exists coding_limit_own (agency_id uuid not null references agency(id) on delete cascade, code text not null, units integer not null, effective_on date not null, ended_on date, edition text not null, primary key (agency_id, code, effective_on))`,
  `create table if not exists coding_release (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, kind text not null, edition text not null, effective_on date not null, rows integer not null, left_out integer not null default 0, loaded_by text, loaded_by_name text, loaded_at timestamptz not null, unique (agency_id, kind, edition))`,
);
const CODE = z.string().regex(/^[A-Z0-9]\d{3}[A-Z0-9]$/, 'A procedure code has 5 characters.'); const DAY = z.iso.date();
defineAction({
  name: 'list_coding_releases', title: 'List loaded coding edits', effect: 'read', permission: ['service_code.view'], description: 'The releases of national coding edits this agency loaded, whether a shared release is in place, and the codes to look for in a new file.',
  input: z.object({}),
  run: async (ctx) => {
    const [releases, codes, shared] = await Promise.all([
      query(`select id, kind, edition, effective_on::text as effective_on, rows, left_out, loaded_by_name, loaded_at from coding_release where agency_id = $1 order by effective_on desc, kind`, [ctx.agency.id]),
      query<{ code: string }>(`select distinct code from o_service_code where agency_id = $1 and deleted_at is null and code ~ '^[A-Z0-9][0-9]{3}[A-Z0-9]$' order by code`, [ctx.agency.id]),
      query<{ edition: string }>(`select max(edition) as edition from coding_edit_pair`),
    ]);
    return { releases, codes: codes.map((c) => c.code), shared: shared[0]?.edition ?? null, can_load: ctx.can('service_code.edit') };
  },
});
defineAction({
  name: 'load_coding_release', title: 'Load a release of national coding edits', effect: 'change', permission: ['service_code.edit'], description: 'Adds a quarter of the national coding edits: pairs of codes not billed together, or the most units of a code in a day. Only codes of the agency’s service code library. Earlier releases stay for earlier dates of service.',
  input: z.object({
    kind: z.enum(['pairs', 'limits']).describe('pairs: codes not billed together. limits: most units in a day.'), edition: z.string().trim().min(2, 'Release is required.').max(40).describe('Name of the release, such as 2027 Q1.'), effective_on: DAY.describe('First day of the release.'), left_out: z.number().int().min(0).max(5_000_000).optional().describe('Rows of the file about codes the agency does not use.'),
    pairs: z.array(z.object({ code1: CODE, code2: CODE, effective_on: DAY, deleted_on: DAY.nullable(), modifier_ok: z.boolean() })).max(20_000).optional().describe('The pairs, for kind pairs.'), limits: z.array(z.object({ code: CODE, units: z.number().int().min(0).max(100_000) })).max(5_000).optional().describe('The limits, for kind limits.'),
  }),
  run: async (ctx, i) => {
    const id = ctx.agency.id; const mine = new Set((await query<{ code: string }>(`select distinct code from o_service_code where agency_id = $1 and deleted_at is null`, [id])).map((r) => r.code)); let n = 0;
    if (i.kind === 'pairs') {
      const list = (i.pairs ?? []).filter((p) => mine.has(p.code1) && mine.has(p.code2)); n = list.length;
      if (n) await query(`insert into coding_edit_own (agency_id, code1, code2, effective_on, deleted_on, modifier_ok, edition) select distinct on (a, b, c) $1::uuid, a, b, c, d, e, $7 from unnest($2::text[], $3::text[], $4::date[], $5::date[], $6::boolean[]) as t(a, b, c, d, e) order by a, b, c, d nulls first on conflict (agency_id, code1, code2, effective_on) do update set deleted_on = excluded.deleted_on, modifier_ok = excluded.modifier_ok, edition = excluded.edition`, [id, list.map((p) => p.code1), list.map((p) => p.code2), list.map((p) => p.effective_on), list.map((p) => p.deleted_on), list.map((p) => p.modifier_ok), i.edition]);
    } else {
      const list = [...new Map((i.limits ?? []).filter((l) => mine.has(l.code)).map((l) => [l.code, l])).values()]; n = list.length;
      if (n) {
        await query(`update coding_limit_own set ended_on = $2::date - 1 where agency_id = $1 and ended_on is null and effective_on < $2::date`, [id, i.effective_on]);
        await query(`insert into coding_limit_own (agency_id, code, units, effective_on, edition) select $1::uuid, c, u, $4::date, $5 from unnest($2::text[], $3::int[]) as t(c, u) on conflict (agency_id, code, effective_on) do update set units = excluded.units, edition = excluded.edition, ended_on = null`, [id, list.map((l) => l.code), list.map((l) => l.units), i.effective_on, i.edition]);
      }
    }
    await query(`insert into coding_release (agency_id, kind, edition, effective_on, rows, left_out, loaded_by, loaded_by_name, loaded_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (agency_id, kind, edition) do update set effective_on = excluded.effective_on, rows = excluded.rows, left_out = excluded.left_out, loaded_by = excluded.loaded_by, loaded_by_name = excluded.loaded_by_name, loaded_at = excluded.loaded_at`, [id, i.kind, i.edition, i.effective_on, n, i.left_out ?? 0, ctx.user.id, ctx.user.name, now()]);
    await logBilling(ctx, `Loaded coding edits ${i.edition}: ${count(n, i.kind === 'pairs' ? 'pair' : 'unit limit')}`);
    return { rows: n };
  },
});
