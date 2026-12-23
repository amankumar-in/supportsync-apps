// Loads the published growth tables (CDC, 2 to 20 years, and WHO, birth to 2 years) that percentiles are worked out from. Run once per server:
//   npx tsx src/scripts/load-growth.ts <chart: weight|height|bmi> <file.csv> "<source and edition>"
// The file is the CSV as published: columns Sex (1 boys, 2 girls), Agemos or Month, L, M, S. The files stay outside this repository.
import '../db/as-script.js';
import { readFileSync } from 'node:fs';
import { pool, query } from '../db/client.js';

const [chart, file, source] = process.argv.slice(2);
if (!['weight', 'height', 'bmi'].includes(chart ?? '') || !file || !source) { console.error('Say the chart (weight, height, bmi), the file and its source.'); process.exit(1); }
const lines = readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.split(',').map((c) => c.trim().replace(/^"|"$/g, '')));
const head = (lines[0] ?? []).map((h) => h.toLowerCase()); const at = (...names: string[]) => head.findIndex((h) => names.includes(h));
const sex = at('sex'); const months = at('agemos', 'month', 'agemonths'); const [l, m, s] = [at('l'), at('m'), at('s')];
if ([sex, months, l, m, s].some((i) => i! < 0)) { console.error(`The file has the columns ${head.join(', ')}. Sex, Agemos, L, M and S are needed.`); process.exit(1); }
let n = 0;
for (const row of lines.slice(1)) {
  const code = { 1: 'M', 2: 'F' }[row[sex]!]; const values = [row[months], row[l!], row[m!], row[s!]].map(Number); if (!code || values.some((v) => !Number.isFinite(v))) continue;
  await query(`insert into growth_reference (chart, sex, months, l, m, s, source) values ($1,$2,$3,$4,$5,$6,$7) on conflict (chart, sex, months) do update set l = excluded.l, m = excluded.m, s = excluded.s, source = excluded.source`, [chart, code, ...values, source]); n++;
}
console.log(`${n} lines of ${chart} loaded.`); await pool.end();
