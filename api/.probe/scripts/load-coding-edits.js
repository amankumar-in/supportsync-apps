// Loads a quarter of the Medicaid NCCI edits that somebody downloaded from CMS and saved as tab or comma separated text.
//   npm run --silent tsx -- src/scripts/load-coding-edits.ts pairs  <file> <edition such as 2027Q1>
//   npm run --silent tsx -- src/scripts/load-coding-edits.ts limits <file> <edition> <first day YYYY-MM-DD>
import { readFileSync } from 'node:fs';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { readPairs, readUnitLimits } from '../modules/billing/coding-edits.js';
import { syncObjectTables } from '../platform/ddl.js';
const [kind, file, edition, from] = process.argv.slice(2);
if (!['pairs', 'limits'].includes(kind ?? '') || !file || !edition || (kind === 'limits' && !/^\d{4}-\d{2}-\d{2}$/.test(from ?? ''))) {
    console.error('Usage: pairs <file> <edition> | limits <file> <edition> <first day>');
    process.exit(1);
}
await runMigrations();
await syncObjectTables();
const text = readFileSync(file, 'utf8');
let n = 0;
if (kind === 'pairs') {
    const rows = readPairs(text);
    if (!rows.length)
        throw new Error('No pairs found in the file.');
    for (let i = 0; i < rows.length; i += 5000) {
        const p = rows.slice(i, i + 5000);
        await query(`insert into coding_edit_pair (code1, code2, effective_on, deleted_on, modifier_ok, edition) select * from unnest($1::text[], $2::text[], $3::date[], $4::date[], $5::boolean[], $6::text[]) on conflict (code1, code2, effective_on) do update set deleted_on = excluded.deleted_on, modifier_ok = excluded.modifier_ok, edition = excluded.edition`, [p.map((x) => x.code1), p.map((x) => x.code2), p.map((x) => x.effective_on), p.map((x) => x.deleted_on), p.map((x) => x.modifier_ok), p.map(() => edition)]);
        n += p.length;
    }
}
else {
    const rows = readUnitLimits(text);
    if (!rows.length)
        throw new Error('No unit limits found in the file.');
    // A new quarter ends the limits before it, so an old date of service still meets the limit of its time.
    await query(`update coding_unit_limit set ended_on = $1::date - 1 where ended_on is null and effective_on < $1::date`, [from]);
    await query(`insert into coding_unit_limit (code, units, effective_on, edition) select * from unnest($1::text[], $2::int[], $3::date[], $4::text[]) on conflict (code, effective_on) do update set units = excluded.units, edition = excluded.edition`, [rows.map((x) => x.code), rows.map((x) => x.units), rows.map(() => from), rows.map(() => edition)]);
    n = rows.length;
}
console.log(`${n} rows of ${edition} loaded.`);
await pool.end();
