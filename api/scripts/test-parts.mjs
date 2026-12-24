// Runs all server tests in parts at the same time, each part on its own new, empty databases, so that no part sees another one's rows.
//   TEST_SERVER_URL=postgres://postgres@127.0.0.1:5440 node scripts/test-parts.mjs [parts] [name] [folders or files...]
// `name` keeps two checkouts apart that test at the same moment; two runs in one checkout also need TEST_LOGS, a folder of their own.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const api = fileURLToPath(new URL('..', import.meta.url));
const server = (process.env.TEST_SERVER_URL ?? 'postgres://localhost:5432').replace(/\/+$/, '');
const parts = Number(process.argv[2] ?? 4);
const name = (process.argv[3] ?? 'main').replace(/\W/g, '_').toLowerCase();
if (!Number.isInteger(parts) || parts < 1 || parts > 12) throw new Error('Give a number of parts from 1 to 12');
const logs = process.env.TEST_LOGS ? `${process.env.TEST_LOGS.replace(/[\\/]+$/, '')}/` : fileURLToPath(new URL('../test-results/', import.meta.url));
mkdirSync(logs, { recursive: true });

const fresh = async (names) => {
  const db = new pg.Client({ connectionString: `${server}/postgres` });
  await db.connect();
  for (const one of names) { await db.query(`drop database if exists ${one} with (force)`); await db.query(`create database ${one}`); }
  await db.end();
};

const run = async (part) => {
  const main = `ss_part_${name}_${part}`; const reports = `${main}_reports`; const log = `${logs}part-${part}.log`;
  await fresh([main, reports]);
  const started = Date.now();
  const code = await new Promise((done) => {
    const out = createWriteStream(log);
    const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--no-file-parallelism', '--reporter=verbose', `--shard=${part}/${parts}`, ...process.argv.slice(4)], {
      cwd: api, env: { ...process.env, NO_COLOR: '1', TEST_DATABASE_URL: `${server}/${main}`, TEST_REPORTS_DATABASE_URL: `${server}/${reports}` },
    });
    child.stdout.pipe(out); child.stderr.pipe(out);
    child.on('close', done);
  });
  const text = readFileSync(log, 'utf8');
  const total = text.split('\n').filter((l) => /^\s*(Test Files|Tests)\s/.test(l)).map((l) => l.trim()).join(' | ');
  console.log(`part ${part}/${parts}: ${code === 0 ? 'passed' : 'FAILED'} in ${Math.round((Date.now() - started) / 1000)} s | ${total || 'no result, see the log'}`);
  for (const line of new Set(text.split('\n').filter((l) => /^\s*FAIL\s/.test(l)))) console.log(`  ${line.trim()}`);
  return code === 0 && total !== '';
};

const results = await Promise.all(Array.from({ length: parts }, (_, i) => run(i + 1)));
process.exit(results.every(Boolean) ? 0 : 1);
