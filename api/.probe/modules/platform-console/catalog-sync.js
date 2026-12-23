// New modules of the catalog reach the agencies and packages that existed before them, once, so that nobody loses a feature by a release.
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit } from './access.js';
import { MODULE_CATALOG } from './entitlements.js';
registerDdl(`create table if not exists pc_catalog_key (key text primary key, added_at timestamptz not null)`);
/** Keys that were there before the list was kept. */
const FIRST = new Set(['core', 'safety', 'export', 'language_es', 'crm', 'scheduling', 'clinical', 'documents', 'messaging', 'eligibility', 'billing', 'exchange', 'workflow', 'reports', 'portal', 'compliance', 'workforce', 'telehealth', 'forms.statewide_prefill', 'forms.plan_pack', 'route.electronic']);
export async function syncCatalog() {
    const known = new Set((await query(`select key from pc_catalog_key`)).map((r) => r.key));
    const fresh = MODULE_CATALOG.filter((m) => !known.has(m.key));
    if (!fresh.length)
        return [];
    const add = fresh.filter((m) => m.scope === 'tenant' && !FIRST.has(m.key)).map((m) => m.key);
    const done = await transaction(async (q) => {
        const mine = (await q(`insert into pc_catalog_key (key, added_at) select unnest($1::text[]), $2 on conflict do nothing returning key`, [fresh.map((m) => m.key), now()])).map((r) => r.key);
        const keys = add.filter((k) => mine.includes(k));
        for (const key of keys) {
            await q(`update pc_package set modules = array_append(modules, $1) where not $1 = any(modules)`, [key]);
            const grant = JSON.stringify({ on: true, source: 'package', reason: 'Added to the catalog' });
            for (const at of ['{entitlements,modules}', '{entitlements,next,modules}'])
                await q(`update agency set settings = jsonb_set(settings, ($1::text[] || $2::text), $3::jsonb) where settings #> $1::text[] is not null and settings #> ($1::text[] || $2::text) is null`, [at, key, grant]);
        }
        return keys;
    });
    for (const key of done)
        await consoleAudit(null, { action: 'catalog.add', area: 'entitlements', target: key, summary: `The module ${MODULE_CATALOG.find((m) => m.key === key).name} was added to the catalog and to every package and agency that existed.` });
    return done;
}
