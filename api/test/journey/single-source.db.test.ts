// One place for each fact, one name for each thing. Read from the server's and the app's own code: it needs no records, so it runs in seconds after every join.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COPY_REPAIRS, OPEN_DOUBLES, OPEN_WRITERS, OWNED } from './owners.js';
import { readPages, readServer, sqlWrites, type Write } from './source.js';

const url = process.env.TEST_DATABASE_URL;
const twice = <T>(list: T[], key: (x: T) => string, place: (x: T) => string) => { const m = new Map<string, Set<string>>(); for (const x of list) m.set(key(x), (m.get(key(x)) ?? new Set()).add(place(x))); return [...m].filter(([, v]) => v.size > 1).map(([k, v]) => `${k}: ${[...v].sort().join(', ')}`); };

describe.skipIf(!url)('one source', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let objects: Array<{ key: string; label: string; fields: Array<{ key: string }> }> = []; let actions: Array<{ name: string; title: string }> = [];
  const { writes, tables } = readServer(); const pages = readPages();
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    // Two routes with one address, two actions with one name or two record types with one key stop the server here.
    app = await (await import('../../src/app.js')).buildApp({ logger: false, pluginTimeout: 120_000 }); objects = (await import('../../src/platform/registry.js')).allObjects(); actions = (await import('../../src/platform/actions.js')).allActions();
  }, 180_000);
  afterAll(async () => { await app?.close(); await (await import('../../src/db/client.js')).pool.end().catch(() => undefined); });

  it('reads the code: writes in calls, in patches built up line by line and in SQL', () => {
    expect(writes.length).toBeGreaterThan(1500); expect(tables.length).toBeGreaterThan(200); expect(pages.length).toBeGreaterThan(150); expect(objects.length).toBeGreaterThan(150); expect(actions.length).toBeGreaterThan(400);
    expect(sqlWrites(`update o_task t set status = 'done', note = coalesce(note, 'a, b = c') from o_member m where t.a = m.b`)).toEqual([{ table: 'o_task', keys: ['status', 'note'], how: 'update' }]);
  });

  it('names only facts that exist', () => {
    const columns = new Set(objects.flatMap((o) => o.fields.map((f) => `o_${o.key}.${f.key}`)));
    expect(OWNED.flatMap((o) => o.columns).filter((c) => c.startsWith('o_') && !columns.has(c))).toEqual([]);
  });

  it('says in one place when a task is late and what holds a charge (tasks/standing.ts, billing/blockers.ts)', async () => {
    const { readdirSync, readFileSync } = await import('node:fs'); const files = (readdirSync(new URL('../../src', import.meta.url), { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')); const wrong: string[] = [];
    for (const f of files) for (const [sql] of readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8').matchAll(/`[^`]*`/g)) {
      // A period (from, to) is no question about late tasks, and a step of a workflow is no task.
      if (f !== 'modules/tasks/standing.ts' && /\bo_task\b/.test(sql) && /(^|[^\w.])due_date <=? |\bt\.due_date <=? /.test(sql) && !/due_date (>=|between) /.test(sql)) wrong.push(`${f}: late tasks`);
      if (/insert into billing_fix/.test(sql) && f !== 'modules/billing/lines.ts') wrong.push(`${f}: fixes`);
    }
    expect(wrong).toEqual([]);
  });

  it('counts the staff of an agency and asks whether its messages leave in one place (setup/agency-facts.ts, messaging/channel.ts)', async () => {
    const { readdirSync, readFileSync } = await import('node:fs'); const files = (readdirSync(new URL('../../src', import.meta.url), { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')); const wrong: string[] = [];
    for (const f of files) {
      const text = readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');
      if (!['modules/setup/agency-facts.ts'].includes(f) && /select count\(\*\)(::int)?( as \w+)? from membership( m)? where (m\.)?agency_id = [\w.$]+ and (m\.)?status (= '(active|invited)'|in \('active', 'invited'\))[)`]/.test(text)) wrong.push(`${f}: staff count`);
      // connections.ts watches the provider's connection itself.
      if (!['modules/messaging/adapters.ts', 'modules/messaging/channel.ts', 'modules/messaging/connections.ts'].includes(f) && /\bchannelStatus\(/.test(text)) wrong.push(`${f}: channelStatus, ask channelOf`);
    }
    expect(wrong).toEqual([]);
  });

  it('lets one area write each owned fact', () => {
    const others = new Set<string>();
    for (const o of OWNED) for (const column of o.columns) {
      const [table, key] = column.split('.') as [string, string]; const may = (w: Write) => o.by.some((b) => w.file.startsWith(b)) || (w.how === 'create' && (o.starts ?? []).some((b) => w.file.startsWith(b)));
      for (const w of writes) if (w.table === table && w.keys.includes(key) && !may(w)) others.add(`${column} is written by ${w.file}, but belongs to ${o.owner} (${o.fact})`);
    }
    const known = OPEN_WRITERS.map((o) => `${o.column} is written by ${o.file}, but belongs to ${OWNED.find((x) => x.columns.includes(o.column))?.owner} (${OWNED.find((x) => x.columns.includes(o.column))?.fact})`);
    expect([...others].filter((x) => !known.includes(x)), 'a new second writer: use the owner’s function').toEqual([]);
    expect(known.filter((x) => !others.has(x)), 'repaired: take the line out of OPEN_WRITERS').toEqual([]);
  });

  it('lets nobody write a copy that follows its source', async () => {
    const { allCopies } = await import('../../src/platform/facts.js'); const copies = allCopies().filter((c) => !c.rule); expect(copies.length).toBeGreaterThan(5); const others: string[] = [];
    for (const c of copies) for (const key of [...Object.keys(c.sets ?? {}), ...(c.workSets ?? []), ...Object.values(c.byHand ?? {})]) for (const w of writes) if (w.table === `o_${c.object}` && w.keys.includes(key) && !(COPY_REPAIRS[w.file] ?? []).includes(key)) others.push(`${w.table}.${key} is written by ${w.file}:${w.line}, but follows other records (${c.key})`);
    expect(others, 'change the record it follows, or its description with defineCopy').toEqual([]);
  });

  it('makes each table in one file', () => {
    expect(twice(tables, (t) => t.name, (t) => t.file).filter((x) => !x.startsWith('outbox_message:'))).toEqual([]);
  });

  it('opens one page at each address', () => {
    expect(twice(pages, (p) => p.path, (p) => `${p.file} ${p.element}`)).toEqual([]);
  });

  it('gives each record type its own name', () => {
    expect(twice(objects, (o) => o.label.toLowerCase(), (o) => o.key)).toEqual([]);
  });

  it('has one action for one job', () => {
    const known = OPEN_DOUBLES.map((d) => [...d.names].sort().join(', ')); const found = twice(actions, (a) => a.title.toLowerCase(), (a) => a.name).map((x) => x.split(': ')[1]!);
    expect(found.filter((x) => !known.includes(x)), 'two actions with one title').toEqual([]);
    expect(known.filter((x) => !found.includes(x)), 'repaired: take the line out of OPEN_DOUBLES').toEqual([]);
  });
});
