// The national growth charts for children and teenagers from 2 to 20 years: weight, height and body mass index. Source: CDC growth charts (2000), data tables as published by the National Center for Health Statistics,
// in the public domain. They ship with the product (api/data) and are loaded once. For children under 2 CDC points to the charts of the World Health Organization, which have their own terms of use and do not ship:
// `src/scripts/load-growth.ts` loads them on a server that may use them.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { outside, query } from '../../db/client.js';
import { across } from '../../db/scope.js';

export const GROWTH_SOURCE = 'CDC growth charts (2000), ages 2 to 20';
async function load(): Promise<void> {
  const [had] = await query<{ n: number }>(`select count(*)::int as n from growth_reference where source = $1`, [GROWTH_SOURCE]);
  const rows = (await readFile(path.resolve(import.meta.dirname, '../../../data/growth-cdc-2000.csv'), 'utf8')).split('\n').slice(1).filter(Boolean).map((l) => l.split(',')); if ((had?.n ?? 0) >= rows.length) return;
  const col = (n: number) => rows.map((r) => r[n]!);
  await query(`insert into growth_reference (chart, sex, months, l, m, s, source) select c, x, a::numeric, l::numeric, m::numeric, s::numeric, $7 from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) as t(c, x, a, l, m, s)
    on conflict (chart, sex, months) do update set l = excluded.l, m = excluded.m, s = excluded.s, source = excluded.source`, [col(0), col(1), col(2), col(3), col(4), col(5), GROWTH_SOURCE]);
}
let ready: Promise<void> | null = null;
/** Loads the charts once for this server. A failed try is made again at the next reading. */
export const growthReady = () => (ready ??= outside(() => across('start-up', load)).catch((e: unknown) => { ready = null; throw e; }));
