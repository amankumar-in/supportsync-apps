// A program with a sensitive tag is not named beside a member before that person opened the member's tagged records. That holds only while every query asks platform/program-name.ts for the name,
// so this test reads the code: a query that takes a program's name, code or other names itself is refused here, with the file and the line.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/** Places where a program stands for itself, beside no member: setup, choices, and files for a plan that is told every service. A new one is a decision: name it with its reason. */
const ALONE: Record<string, [places: number, why: string]> = {
  'modules/platform-console/packs/sections.ts': [1, 'setup that travels between agencies'], 'modules/platform-console/packs/store.ts': [1, 'setup that travels between agencies'],
  'modules/workflow/definitions.ts': [2, 'which program a workflow is for'], 'modules/programs/case.ts': [1, 'a program without a workflow, told once to whoever sets it up'], 'modules/billing/charge-templates.ts': [1, 'which program a template is for'], 'modules/billing/route-register.ts': [1, 'which contract is ready to bill'],
  'modules/billing/month-end.ts': [1, 'totals of a whole month for accounting, without a member'], 'modules/billing/month-figures.ts': [1, 'totals of a whole month for accounting, without a member; its list of charges uses programWordSql'], 'modules/time/funding.ts': [1, 'the programs staff choose from for their own hours'], 'modules/time/reports.ts': [2, 'hours and expenses of staff'], 'modules/time/expenses.ts': [1, 'expenses of staff'],
  'modules/meds/record.ts': [1, 'counts of a medication cabinet, of no member'], 'modules/visits/recordings.ts': [1, 'how much storage recordings take, without a member'], 'modules/portal/settings.ts': [1, 'choices in the settings'], 'modules/visits/actions.ts': [1, 'choices in the settings'], 'modules/reports/service.ts': [2, 'the filter a person chose themselves'],
  'modules/programs/case-work.ts': [1, 'the programs a case can move to'], 'modules/programs/rules.ts': [1, 'the rules of a program'], 'modules/casework/supervisor.ts': [1, 'the choices of a filter; the database counts no tagged case for them'],
  'routes/exchange.ts': [1, 'choices in the settings'], 'routes/meds.ts': [2, 'which programs give medication'], 'routes/reports.ts': [1, 'choices of a filter'], 'modules/scheduling/events.ts': [1, 'read with its tag; presentInstance names it with mayNameProgram'],
  'modules/intake/web-referral.ts': [1, 'the programs an agency chose to name on its public referral form, before there is any member'], 'modules/partners/incoming.ts': [1, 'the programs an agency chose to name on its partner page, before there is any member'],
  'modules/exchange/outbound.ts': [1, 'the file a health plan is owed, which names the program to the plan'],
  'modules/workforce/service.ts': [1, 'the program a training is required for, of no member'],
  'routes/eligibility.ts': [1, 'choices in the eligibility settings'],
  'modules/compliance/program.ts': [1, 'the programs a staff member works in, for training'], 'modules/platform-console/support-access.ts': [2, 'the program a support access is limited to, chosen before any record is opened'],
  'modules/programs/from-contact.ts': [1, 'programs a new referral can go to; a restricted case is not counted, so the list tells nothing about it'], 'modules/programs/starter-catalog.ts': [2, 'setup of the agency’s programs'],
  'modules/compliance/auditors.ts': [2, 'the programs an auditor is approved for, without a member'], 'modules/export/agency-export.ts': [1, 'the scope of an export; a program with a tag reads “Restricted program”'], 'modules/setup/paper.ts': [1, 'which program has a letterhead of its own'], 'modules/workforce/access.ts': [1, 'where a colleague works'], 'modules/workforce/rights.ts': [1, 'the programs of two roles of staff, compared'],
  'platform/engine.ts': [1, 'the program somebody chose just now, where a feature is off'], 'modules/setup/features.ts': [1, 'for which programs a feature is off'],
  'modules/workforce/leaving.ts': [1, 'the programs a colleague is held to, beside no member'], 'modules/workforce/people-list.ts': [1, 'the programs a colleague works in, for the staff list'],
  'modules/security/telling-words.ts': [1, 'compares words with the names and gives back only the tag'],
};
const root = new URL('../../src/', import.meta.url);
const COLUMNS = '(name|code|aliases)';
/** The query around a place in the code: from the opening of its text to the end of it. */
const around = (s: string, at: number): string => { const from = Math.max(s.lastIndexOf('(`', at), s.lastIndexOf("('select", at), at - 2500, 0); const ends = ['`, [', "', [", '`)', '`;'].map((e) => s.indexOf(e, at)).filter((i) => i >= 0); return s.slice(from, Math.min(...ends, at + 2500)); };

export function direct(source: string): number[] {
  const hits = new Set<number>(); const line = (at: number) => source.slice(0, at).split('\n').length;
  for (const m of source.matchAll(/\bo_program(?: (?:as )?([a-z]\w*))?\b(?!_)/g)) {
    const alias = m[1] && !['where', 'order', 'set', 'on', 'left', 'join', 'limit', 'group'].includes(m[1]) ? m[1] : null; const sql = around(source, m.index);
    if (alias && new RegExp(`(?<![\\w.$'])${alias}\\.${COLUMNS}\\b`).test(sql)) hits.add(line(m.index));
    if (!alias && new RegExp(`\\bselect\\b[^]*(?<![.\\w$'])${COLUMNS}\\b[^]*\\bfrom o_program\\b`).test(sql)) hits.add(line(m.index));
  }
  // The table's name in a variable.
  for (const m of source.matchAll(/'o_program'/g)) if (/select name from \$\{\w+\}/.test(source.slice(Math.max(0, m.index - 600), m.index + 600))) hits.add(line(m.index));
  return [...hits];
}

it('finds a query that reads the name of a program itself', () => {
  expect(direct('query(`select e.id, p.name as program from o_episode e join o_program p on p.id = e.program_id`, [x])')).toEqual([1]);
  expect(direct('query(`select name from o_program where id = $1`, [x])')).toEqual([1]);
  expect(direct("query(`select ${programNameSql('p', 'e.member_id')} as program from o_episode e join o_program p on p.id = e.program_id`, [x])")).toEqual([]);
});
it('no query names a program beside a member without asking whether this person may read it', () => {
  const found = readdirSync(root, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).filter((f) => f.endsWith('.ts') && !f.startsWith('scripts/') && f !== 'platform/program-name.ts')
    .flatMap((f) => { const at = direct(readFileSync(new URL(f, root), 'utf8')); return at.length === (ALONE[f]?.[0] ?? 0) ? [] : at.map((n) => `${f}:${n}: use programNameSql, programIdSql or programName of platform/program-name.ts`).concat(at.length ? [] : [`${f}: nothing left to allow`]); });
  expect(found).toEqual([]);
});
