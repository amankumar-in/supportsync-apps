// The report formula language: what it accepts, what it works out, and what it refuses.
import { describe, expect, it } from 'vitest';
import { compileSql, evaluate, formulaRefs, parseFormula, type SqlEnv } from '../../src/modules/reports/formula.js';

function sqlEnv(fields: Record<string, { sql: string; type: 'number' | 'text' | 'date' | 'datetime' | 'boolean' }>) {
  const params: unknown[] = [];
  const env: SqlEnv = {
    param: (value) => { params.push(value); return `$${params.length}`; },
    resolve: (name) => { const field = fields[name]; if (!field) throw new Error(`Unknown field ${name}`); return field; },
    timezone: 'America/Los_Angeles', today: '2026-12-20', now: '2026-12-20T18:00:00.000Z',
  };
  return { env, params };
}
const calc = (formula: string, values: Record<string, number | string | null> = {}, totals: Record<string, number> = {}) =>
  evaluate(parseFormula(formula), { get: (name) => { if (!(name in values)) throw new Error(`Unknown measure ${name}`); return values[name]!; }, total: (name) => totals[name] ?? null });

describe('report formulas: summary values', () => {
  it('follows the usual order of arithmetic', () => {
    expect(calc('1 + 2 * 3')).toBe(7);
    expect(calc('(1 + 2) * 3')).toBe(9);
    expect(calc('-4 + 10 / 4')).toBe(-1.5);
    expect(calc('10 % 4')).toBe(2);
  });
  it('works out a rate from two measures', () => {
    expect(calc('accepted / total * 100', { accepted: 3, total: 12 })).toBe(25);
    expect(calc('ROUND(accepted / total * 100, 1)', { accepted: 1, total: 3 })).toBe(33.3);
  });
  it('gives an empty value, not an error, when dividing by zero or by an empty value', () => {
    expect(calc('a / b', { a: 5, b: 0 })).toBeNull();
    expect(calc('a / b', { a: 5, b: null })).toBeNull();
    expect(calc('a + 1', { a: null })).toBeNull();
  });
  it('supports IF, comparisons, AND, OR and NOT', () => {
    expect(calc('IF(a > 10, "High", "Low")', { a: 11 })).toBe('High');
    expect(calc('IF(a >= 10 AND b < 5, 1, 0)', { a: 10, b: 9 })).toBe(0);
    expect(calc('IF(a >= 10 OR b < 5, 1, 0)', { a: 10, b: 9 })).toBe(1);
    expect(calc('IF(NOT a = 1, "x", "y")', { a: 1 })).toBe('y');
    expect(calc('COALESCE(a, 0) + 1', { a: null })).toBe(1);
    expect(calc('MAX(a, b) - MIN(a, b)', { a: 2, b: 9 })).toBe(7);
  });
  it('works out a percent of the grand total', () => {
    expect(calc('PERCENT_OF_TOTAL(members)', { members: 5 }, { members: 20 })).toBe(25);
  });
  it('lists the names a formula uses', () => {
    expect([...formulaRefs(parseFormula('IF([a.b] > 0, c / {d}, 0)'))].sort()).toEqual(['a.b', 'c', 'd']);
  });
  it('refuses date functions in a summary formula', () => {
    expect(() => calc('TODAY()')).toThrow(/column formula/);
  });
});

describe('report formulas: turned into SQL', () => {
  const fields = {
    amount: { sql: 't."amount"', type: 'number' as const }, probability: { sql: 't."probability"', type: 'number' as const },
    status: { sql: 't."status"', type: 'text' as const }, closed_on: { sql: 't."closed_on"', type: 'date' as const }, enrolled_on: { sql: 't."enrolled_on"', type: 'date' as const },
    signed_at: { sql: 't."signed_at"', type: 'datetime' as const }, 'member_id.date_of_birth': { sql: 'j1."date_of_birth"', type: 'date' as const },
  };
  it('sends every number and piece of text as a query parameter', () => {
    const { env, params } = sqlEnv(fields);
    const part = compileSql(parseFormula('IF([status] = "enrolled", [amount] * 2, 0)'), env);
    expect(part.type).toBe('number');
    expect(part.sql).toBe('(case when (t."status" = $1::text) then (t."amount" * $2::numeric) else $3::numeric end)');
    expect(params).toEqual(['enrolled', 2, 0]);
  });
  it('never divides by zero', () => {
    const { env } = sqlEnv(fields);
    expect(compileSql(parseFormula('amount / probability'), env).sql).toBe('(t."amount" / nullif(t."probability", 0))');
  });
  it('counts days between dates, and reads timestamps in the agency time zone', () => {
    const { env, params } = sqlEnv(fields);
    expect(compileSql(parseFormula('DATEDIFF(closed_on, enrolled_on)'), env).sql).toBe('(t."closed_on" - t."enrolled_on")');
    expect(compileSql(parseFormula('DATEDIFF(TODAY(), signed_at, "days")'), env).sql).toBe('($1::date - ((t."signed_at") at time zone $2)::date)');
    expect(params).toEqual(['2026-12-20', 'America/Los_Angeles']);
  });
  it('works out an age through a linked record', () => {
    const { env } = sqlEnv(fields);
    expect(compileSql(parseFormula('AGE([member_id.date_of_birth])'), env)).toEqual({ sql: 'extract(year from age($1::date, j1."date_of_birth"))', type: 'number' });
  });
  it('two minus signs are arithmetic, never the start of a SQL comment', () => {
    const { env } = sqlEnv(fields);
    const part = compileSql(parseFormula('amount -- probability'), env);
    expect(part.sql).toBe('(t."amount" - (-t."probability"))');
    expect(part.sql).not.toContain('--');
  });
  it('text with quotes or SQL in it stays data', () => {
    const { env, params } = sqlEnv(fields);
    const nasty = `x'; drop table o_member; --`;
    const part = compileSql(parseFormula(`IF([status] = "${nasty}", 1, 0)`), env);
    expect(part.sql).not.toContain('drop');
    expect(params[0]).toBe(nasty);
  });
});

describe('report formulas: unsafe or wrong input is refused', () => {
  const refuse = (formula: string, message?: RegExp) => it(`refuses ${JSON.stringify(formula).slice(0, 60)}`, () => { expect(() => parseFormula(formula)).toThrow(message ?? /Formula/); });
  refuse('1; drop table o_member', /not allowed/);
  refuse('`id`', /not allowed/);
  refuse('amount $$ x', /not allowed/);
  refuse('pg_sleep(10)', /no function called pg_sleep/);
  refuse('(select 1)');
  refuse('select password from "user"');
  refuse('[amount"]; drop', /not a field name/);
  refuse('[../../etc]', /not a field name/);
  refuse('IF(1, 2)', /IF is written as/);
  refuse('1 +', /ends too soon/);
  refuse('((1)', /bracket/);
  refuse('"unterminated', /closing quote/);
  refuse('', /type a formula/);
  refuse('1 2');
  refuse('x'.repeat(2001), /characters or fewer/);
  refuse(`${'('.repeat(60)}1${')'.repeat(60)}`, /nested/);
  it('refuses a field the report does not have', () => {
    const { env } = sqlEnv({});
    expect(() => compileSql(parseFormula('secret_field + 1'), env)).toThrow(/Unknown field/);
  });
  it('refuses a unit DATEDIFF does not know, and a unit that is not plain text', () => {
    const { env } = sqlEnv({ a: { sql: 't.a', type: 'date' }, b: { sql: 't.b', type: 'date' } });
    expect(() => compileSql(parseFormula('DATEDIFF(a, b, "fortnights")'), env)).toThrow(/DATEDIFF counts/);
    expect(() => compileSql(parseFormula('DATEDIFF(a, b, a)'), env)).toThrow(/unit in quotes/);
  });
});
