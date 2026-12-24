// The statewide layout, the validator, per-plan packaging, timing and column maps. No database.
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { cadenceText, expectedDates, lastBusinessDay, nthBusinessDay } from '../../src/modules/exchange/calendar.js';
import { transformIn, transformOut } from '../../src/modules/exchange/transforms.js';
import { blankPlan, matchName, readTemplate, recognizeName, samplePlan, templatesToAskFor, cencalStarter, checkProfile, dateFromStatewide, dateToStatewide, fileNameFor, headerSlots, mapTable, readPlanFile, statewideDefault, statewideToIso, toCells, writePlanFile, type Profile } from '../../src/modules/exchange/packaging.js';
import { allFiles, codeLists, codesOf, col, columnsOf, FILE_KINDS, type FileKind } from '../../src/modules/exchange/schema.js';
import { parseCsv, readTable, writeCsv } from '../../src/modules/exchange/table.js';
import { conditionText, validateRows } from '../../src/modules/exchange/validate.js';
import { baseRow, sampleRows } from './samples.js';

const errors = (kind: FileKind, rows: Parameters<typeof validateRows>[1]) => validateRows(kind, rows).filter((p) => p.level === 'error');
const warnings = (kind: FileKind, rows: Parameters<typeof validateRows>[1]) => validateRows(kind, rows).filter((p) => p.level === 'warning');

describe('statewide layout as data', () => {
  it('holds the five files with DHCS’s column counts, 239 columns and 108 codes in 19 lists', () => {
    expect(Object.fromEntries(allFiles().map((f) => [f.id, f.columns.length]))).toEqual({ MIF: 94, ECM_RTF: 46, OUTREACH: 4, CS_AUTH: 53, CS_RTF: 42 });
    expect(allFiles().reduce((n, f) => n + f.columns.length, 0)).toBe(239);
    expect(Object.keys(codeLists())).toHaveLength(19);
    expect(Object.values(codeLists()).reduce((n, l) => n + l.length, 0)).toBe(108);
    expect(allFiles().filter((f) => f.direction === 'inbound').map((f) => f.id)).toEqual(['MIF', 'CS_AUTH']);
  });
  it('counts required, conditional, when-it-applies and optional columns as DHCS prints them', () => {
    const count = (kind: FileKind) => ['Yes', 'Conditional', 'IfApplicable', 'Optional'].map((r) => columnsOf(kind).filter((c) => c.requirement === r).length);
    expect(count('MIF')).toEqual([75, 2, 0, 17]);
    expect(count('ECM_RTF')).toEqual([34, 5, 3, 4]);
    expect(count('CS_AUTH')).toEqual([35, 8, 4, 6]);
    expect(count('CS_RTF')).toEqual([27, 5, 1, 9]);
  });
  it('every conditional column has a readable condition and every code column a list', () => {
    for (const f of allFiles()) for (const c of f.columns) {
      if (c.requirement === 'Conditional') expect(conditionText(f.id, c.condition!)).toMatch(/ is /);
      if (c.format === 'code') expect(codeLists()[c.codes!]!.length).toBeGreaterThan(0);
    }
    expect(conditionText('ECM_RTF', 'IF Referral Status = 5')).toBe('Referral Status is 5 (Referral Loop Closed)');
  });
});

describe('validator', () => {
  it.each(FILE_KINDS)('accepts the fictional sample rows for %s', (kind) => {
    expect(errors(kind, sampleRows(kind))).toEqual([]);
  });
  it('reports a missing required value with its row and column', () => {
    const row = baseRow('MIF');
    delete row[col('MIF', 'Member Last Name')];
    expect(errors('MIF', [baseRow('MIF'), row])).toMatchObject([{ row: 1, column: 'MIF.T1.04', code: 'required', page: columnsOf('MIF').find((c) => c.id === 'MIF.T1.04')!.page }]); expect(columnsOf('MIF').every((c) => c.page)).toBe(true);
  });
  it('requires the skilled nursing facility only for nursing facility residents', () => {
    const row = baseRow('MIF');
    expect(errors('MIF', [row])).toEqual([]);
    row[col('MIF', 'ECM Population(s) of Focus: Adult – Nursing Facility Residents Transitioning to Community')] = '1';
    expect(errors('MIF', [row]).map((p) => p.column)).toEqual(['MIF.T1.49', 'MIF.T1.50']);
    expect(errors('MIF', [row])[0]!.message).toContain('Nursing Facility Residents');
  });
  it('requires the new address only when the new-address flag is 1, and not the city or ZIP for a homeless member', () => {
    const row = baseRow('ECM_RTF');
    row[col('ECM_RTF', 'Member New Address Indicator')] = '1';
    expect(errors('ECM_RTF', [row]).map((p) => p.column)).toEqual(['ECM_RTF.T5.03', 'ECM_RTF.T5.04', 'ECM_RTF.T5.05']);
    row[col('ECM_RTF', 'Member Homelessness Indicator')] = '1';
    expect(errors('ECM_RTF', [row]).map((p) => p.column)).toEqual(['ECM_RTF.T5.03']);
  });
  it('requires the loop closure reason only when the referral loop is closed', () => {
    const row = baseRow('ECM_RTF');
    row[col('ECM_RTF', 'Referral Status')] = '4';
    expect(errors('ECM_RTF', [row])).toEqual([]);
    row[col('ECM_RTF', 'Referral Status')] = '5';
    expect(errors('ECM_RTF', [row])).toMatchObject([{ column: 'ECM_RTF.T7.08', code: 'conditional' }]);
  });
  it('requires the Community Supports discontinuation code, household and population only in their cases', () => {
    const row = baseRow('CS_RTF');
    row[col('CS_RTF', 'Current Status of Member Engagement')] = '4';
    row[col('CS_RTF', 'Community Supports services the Member is receiving: Transitional Rent')] = '1';
    expect(errors('CS_RTF', [row]).map((p) => p.column)).toEqual(['CS_RTF.T5.17', 'CS_RTF.T5.22', 'CS_RTF.T5.23']);
  });
  it('requires the effective date when approved and the denial reason when denied', () => {
    const row = baseRow('CS_AUTH');
    row[col('CS_AUTH', 'Referral Authorization Status')] = '4';
    expect(errors('CS_AUTH', [row]).map((p) => p.column)).toEqual(['CS_AUTH.T2.22']);
    row[col('CS_AUTH', 'Referral Authorization Status')] = '1';
    expect(errors('CS_AUTH', [row]).map((p) => p.column)).toEqual(['CS_AUTH.T2.20', 'CS_AUTH.T3.01', 'CS_AUTH.T3.02', 'CS_AUTH.T3.03', 'CS_AUTH.T3.04', 'CS_AUTH.T3.05', 'CS_AUTH.T3.08']);
  });
  it('checks code lists: each file keeps its own discontinuation codes', () => {
    const ecm = baseRow('ECM_RTF');
    ecm[col('ECM_RTF', 'Discontinuation Reason Code')] = '16';
    expect(errors('ECM_RTF', [ecm])).toMatchObject([{ column: 'ECM_RTF.T5.33', code: 'code' }]);
    const cs = baseRow('CS_RTF');
    cs[col('CS_RTF', 'Discontinuation Reason Code')] = '16';
    expect(errors('CS_RTF', [cs])).toEqual([]);
    const outreach = baseRow('OUTREACH');
    outreach[col('OUTREACH', 'Outreach Attempt Method')] = 'Phone';
    expect(errors('OUTREACH', [outreach])[0]!.message).toContain('In-Person');
  });
  it('checks formats: dates, zero dates, phones, ZIP, NPI, indicators, period', () => {
    const bad = (label: string, value: string) => { const row = baseRow('MIF'); row[col('MIF', label)] = value; return errors('MIF', [row]).map((p) => p.code); };
    expect(bad('Member Date of Birth (MM/DD/YYYY)', '1970-01-15')).toEqual(['format']);
    expect(bad('Member Date of Birth (MM/DD/YYYY)', '02/30/1970')).toEqual(['format']);
    expect(bad('Member Date of Birth (MM/DD/YYYY)', '00/00/0000')).toEqual(['format']);
    expect(bad('Medi-Cal Renewal Date (MM/DD/YYYY)', '00/00/0000')).toEqual([]);
    expect(bad('Member Primary Phone Number', '805-555-0100')).toEqual(['format']);
    expect(bad('Member Residential Zip Code', '9345')).toEqual(['format']);
    expect(bad('Primary Care Provider/Clinic National Provider Identifier (NPI)', '123')).toEqual(['format']);
    expect(bad('Member Homelessness Indicator', 'NA')).toEqual(['format']);
    expect(bad('Clinical chronic condition indicator: Asthma', 'NA')).toEqual([]);
    expect(bad('Member Information File Reporting Period', '01/01/2026-01/31/2026')).toEqual(['format']);
    const rtf = baseRow('ECM_RTF');
    rtf[col('ECM_RTF', 'Recommendation for Discontinuation Date (MM/DD/YYYY)')] = '01/31/2026';
    expect(errors('ECM_RTF', [rtf])).toEqual([]);
  });
  it('warns about homeless placeholders used the wrong way, and a denial reason without a denial', () => {
    const row = baseRow('MIF');
    row[col('MIF', 'Member Residential Zip Code')] = '99999';
    row[col('MIF', 'Member Residential Address')] = 'HOMELESS';
    expect(warnings('MIF', [row]).map((p) => p.code).sort()).toEqual(['homeless_placeholder', 'placeholder_wording', 'zip_placeholder']);
    const auth = baseRow('CS_AUTH');
    auth[col('CS_AUTH', 'Referral Authorization Status')] = '2';
    auth[col('CS_AUTH', 'Denial Reason Code')] = '3';
    expect(warnings('CS_AUTH', [auth]).map((p) => p.code)).toEqual(['denial_without_denied']);
  });
  it('rejects a column that is not a DHCS element', () => {
    expect(errors('OUTREACH', [{ ...baseRow('OUTREACH'), 'OUTREACH.T8.99': 'x' }])).toMatchObject([{ code: 'unknown_column' }]);
  });
});

describe('plan packaging', () => {
  const zz = (): Profile => {
    const p = statewideDefault();
    p.status = 'not_confirmed';
    const order = columnsOf('MIF').map((c) => c.id);
    p.files.MIF = { ...p.files.MIF, format: 'xlsx', sheet: 'Member Info', order: [order[2]!, order[3]!, order[0]!, order[1]!, ...order.slice(4)], rename: { 'MIF.T1.01': 'CIN', 'MIF.T1.03': 'First', 'MIF.T1.04': 'Last' }, extraColumns: [{ header: 'ZZ Internal Region', mutuallyAgreed: true, agreementRef: 'ZZTEST' }] };
    p.files.ECM_RTF = { ...p.files.ECM_RTF, format: 'csv', header: 'id', dateFormat: 'YYYYMMDD', valueMaps: { 'ECM_RTF.T5.01': { Y: '1', X: '0' } }, fileName: 'PRTF_{NPI}_{PROVIDER}_{MMYYYY}_{MMDDYYYY}.csv', extraColumns: [{ header: 'CIN', mutuallyAgreed: true, position: 'start', source: 'member.cin' }] };
    return p;
  };

  it('the statewide default and the CenCal starting point follow the rules; CenCal is not confirmed', () => {
    expect(checkProfile(statewideDefault())).toEqual([]);
    expect(checkProfile(cencalStarter())).toEqual([]);
    expect(cencalStarter().status).toBe('not_confirmed');
    expect(cencalStarter().files.MIF!.cadences!.every((c) => c.confirmed === false)).toBe(true);
  });
  it('refuses a profile that drops a DHCS element, repeats one, or has an extra column that was not agreed', () => {
    const dropped = zz(); dropped.files.MIF!.order = dropped.files.MIF!.order!.slice(1);
    expect(checkProfile(dropped)[0]).toContain('may not drop');
    const twice = zz(); twice.files.MIF!.order = [...twice.files.MIF!.order!, 'MIF.T1.01'];
    expect(checkProfile(twice).join(' ')).toContain('listed twice');
    // A column that nobody agreed to is refused. Only one the product proposes may stand, while the setup is unconfirmed.
    const extra = zz(); extra.files.MIF!.extraColumns = [{ header: 'Region', mutuallyAgreed: false }];
    expect(checkProfile(extra).join(' ')).toContain('not marked as agreed');
    extra.files.MIF!.extraColumns = [{ header: 'Region', mutuallyAgreed: false, proposed: true }]; expect(checkProfile(extra)).toEqual([]);
    extra.status = 'confirmed'; extra.confirmationRef = 'ZZTEST email';
    expect(checkProfile(extra).join(' ')).toContain('not marked as agreed');
    const sameHeader = zz(); sameHeader.files.MIF!.rename = { 'MIF.T1.03': 'Name', 'MIF.T1.04': 'Name' };
    expect(checkProfile(sameHeader).join(' ')).toContain('same header');
  });
  it('holds a code the plan does not take, accepts the codes it adds, and puts nothing in their place', () => {
    const column = columnsOf('ECM_RTF').find((c) => c.codes && c.requirement !== 'Yes')!; const code = codesOf(column.codes!, 'ECM_RTF')[0]!.code; const row = { [column.id]: code }; const about = (plan: Parameters<typeof validateRows>[2]) => validateRows('ECM_RTF', [row], plan).filter((p) => p.column === column.id && p.level === 'error');
    expect(about({})).toEqual([]); expect(about({ plan: { refusedCodes: { [column.id]: [code] } } })).toMatchObject([{ code: 'plan_code', message: expect.stringContaining('The plan does not take') }]); expect(row[column.id]).toBe(code);
    expect(validateRows('ECM_RTF', [{ [column.id]: 'ZZ9' }]).some((p) => p.column === column.id && p.code === 'code')).toBe(true); expect(validateRows('ECM_RTF', [{ [column.id]: 'ZZ9' }], { plan: { extraCodes: { [column.id]: [{ code: 'ZZ9', meaning: 'ZZTEST' }] } } }).some((p) => p.column === column.id && p.code === 'code')).toBe(false);
    const p = cencalStarter(); p.files.ECM_RTF!.refusedCodes = { [column.id]: ['ZZ9'] }; expect(checkProfile(p).join(' ')).toContain('has no state code ZZ9'); p.files.ECM_RTF!.refusedCodes = { [column.id]: [code] }; p.files.ECM_RTF!.extraCodes = { [column.id]: [{ code, meaning: 'ZZTEST' }] }; expect(checkProfile(p).join(' ')).toContain('already has the code');
  });
  it('a confirmed profile needs a note of where it was confirmed, and one for each extra column', () => {
    const p = zz(); p.status = 'confirmed'; p.files.ECM_RTF!.extraColumns![0]!.agreementRef = '';
    const problems = checkProfile(p).join(' ');
    expect(problems).toContain('where the plan confirmed it');
    expect(problems).toContain('where it was agreed');
    p.confirmationRef = 'ZZTEST email 01/02/2026'; p.files.ECM_RTF!.extraColumns![0]!.agreementRef = 'ZZTEST contract';
    expect(checkProfile(p)).toEqual([]);
  });
  it('converts dates per profile in both directions', () => {
    expect(dateToStatewide('20260115', 'YYYYMMDD')).toBe('01/15/2026');
    expect(dateToStatewide('2026-01-15', 'YYYY-MM-DD')).toBe('01/15/2026');
    expect(dateToStatewide('1/5/2026', 'M/D/YYYY')).toBe('01/05/2026');
    expect(dateToStatewide('00000000', 'YYYYMMDD')).toBe('00/00/0000');
    expect(dateToStatewide('not a date', 'YYYYMMDD')).toBe('not a date');
    expect(dateFromStatewide('01/15/2026', 'YYYYMMDD')).toBe('20260115');
    expect(dateFromStatewide('01312026', 'YYYY-MM-DD')).toBe('2026-01-31');
    expect(dateFromStatewide('01/05/2026', 'M/D/YYYY')).toBe('1/5/2026');
    expect(statewideToIso('02/30/2026')).toBeNull();
    expect(statewideToIso('00/00/0000')).toBeNull();
    expect(statewideToIso('12/31/1969')).toBe('1969-12-31');
  });
  it('writes headers, order, extra columns, dates and the plan’s own values, and reads them back unchanged', async () => {
    const p = zz();
    const rows = sampleRows('ECM_RTF');
    const extras = [{ CIN: '90000001A' }, { CIN: '90000002A' }];
    const cells = toCells(p, 'ECM_RTF', rows, extras);
    expect(cells[0]!.slice(0, 3)).toEqual(['CIN', 'ECM_RTF.T5.01', 'ECM_RTF.T5.02']);
    expect(cells[1]![0]).toBe('90000001A');
    expect(cells[2]![1]).toBe('Y');
    expect(cells[1]![headerSlots(p, 'ECM_RTF').findIndex((s) => s.columnId === 'ECM_RTF.T5.26')]).toBe('20260115');
    expect(cells[1]![headerSlots(p, 'ECM_RTF').findIndex((s) => s.columnId === 'ECM_RTF.T7.02')]).toBe('20260101.20260131');
    const { buffer } = await writePlanFile(p, 'ECM_RTF', rows, extras);
    const back = await readPlanFile(p, 'ECM_RTF', buffer, 'PRTF.csv');
    expect(back.rows).toEqual(rows);
    expect(back.extras).toEqual(extras);
    expect(back.missingHeaders).toEqual([]);
    expect(validateRows('ECM_RTF', back.rows).filter((x) => x.level === 'error')).toEqual([]);
  });
  it('keeps leading zeros and zero placeholders through an Excel round trip', async () => {
    const p = zz();
    const rows = sampleRows('MIF').map((r) => ({ ...r, [col('MIF', 'Member Residential Zip Code')]: '00501', [col('MIF', 'Member Primary Phone Number')]: '0000000000' }));
    const { buffer } = await writePlanFile(p, 'MIF', rows, [{ 'ZZ Internal Region': '007' }, {}]);
    const back = await readPlanFile(p, 'MIF', buffer, 'mif.xlsx');
    expect(back.headers.slice(0, 3)).toEqual(['First', 'Last', 'CIN']);
    expect(back.rows).toEqual(rows);
    expect(back.extras[0]).toEqual({ 'ZZ Internal Region': '007' });
    expect(back.sheet).toBe('Member Info');
  });
  it('reads a workbook re-saved by Excel with typed numbers and dates', async () => {
    const workbook = new ExcelJS.Workbook();
    const ws = workbook.addWorksheet('OUTREACH');
    ws.addRow(columnsOf('OUTREACH').map((c) => c.label));
    ws.addRow(['90000001A', 1, new Date(Date.UTC(2026, 0, 15)), 'In-Person']);
    const back = await readPlanFile(statewideDefault(), 'OUTREACH', Buffer.from(await workbook.xlsx.writeBuffer()), 'outreach.xlsx');
    expect(back.rows).toEqual([{ 'OUTREACH.T8.01': '90000001A', 'OUTREACH.T8.02': '1', 'OUTREACH.T8.03': '01/15/2026', 'OUTREACH.T8.04': 'In-Person' }]);
  });
  it('reports unexpected and missing headers instead of dropping them', () => {
    const headers = [...columnsOf('OUTREACH').map((c) => c.label).slice(0, 3), 'Surprise'];
    const mapped = mapTable(statewideDefault(), 'OUTREACH', { headers, rows: [['90000001A', '1', '01/15/2026', 'kept']] });
    expect(mapped.unexpectedHeaders).toEqual(['Surprise']);
    expect(mapped.missingHeaders).toEqual(['Outreach Attempt Method']);
    expect(mapped.raw[0]!.Surprise).toBe('kept');
  });
  it('understands headers typed with plain dashes and apostrophes', () => {
    const label = 'ECM Population(s) of Focus: Adult - Birth Equity Population of Focus';
    const mapped = mapTable(statewideDefault(), 'MIF', { headers: [label, "member's managed care plan"], rows: [['1', 'ZZTEST Plan']] });
    expect(mapped.rows[0]).toEqual({ 'MIF.T1.36': '1', 'MIF.T4.04': 'ZZTEST Plan' });
  });
  it('writes text files the way the plan asks: quotes, line ends and character set, and reads them back', async () => {
    const rows = [['Name', 'City'], ['Muñoz', 'Los Ángeles']];
    expect(writeCsv(rows, ',', { quoting: 'all', lineEnding: 'lf' }).toString()).toBe('"Name","City"\n"Muñoz","Los Ángeles"\n');
    const windows = writeCsv(rows, ',', { encoding: 'windows-1252' }); expect(windows.includes(Buffer.from([0xf1]))).toBe(true);
    expect(await readTable(windows, 'a.csv')).toMatchObject({ rows: [['Muñoz', 'Los Ángeles']], encoding: 'windows-1252' });
    expect([...writeCsv(rows, ',', { encoding: 'utf-8-bom' }).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); expect((await readTable(writeCsv(rows, ',', { encoding: 'utf-8-bom' }), 'a.csv')).headers[0]).toBe('Name');
    expect(() => writeCsv([['Łukasz']], ',', { encoding: 'windows-1252' })).toThrow(/has no “Ł”/);
  });
  it('adds the empty tabs of other files to a workbook when the plan wants them', async () => {
    const { buffer } = await writePlanFile(samplePlan(), 'ECM_RTF', sampleRows('ECM_RTF')); const book = new ExcelJS.Workbook(); await book.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(book.worksheets.map((w) => [w.name, w.actualRowCount])).toEqual([['Return', sampleRows('ECM_RTF').length + 1], ['Outreach', 1]]);
    const csv = zz(); csv.files.ECM_RTF!.headerTabs = ['OUTREACH']; expect(checkProfile(csv).join(' ')).toContain('need an Excel workbook');
  });
  it('the sample plan and a blank setup follow the rules, and the sample is never a real plan', () => {
    expect(checkProfile(samplePlan())).toEqual([]); expect(samplePlan().status).toBe('fictional'); expect(checkProfile(blankPlan())).toEqual([]); expect(Object.values(blankPlan().files).some((f) => f!.enabled || f!.fileName || f!.cadences!.length)).toBe(false);
  });
  it('knows a file by its name: the plan’s monthly and weekly member files, whatever the case or spaces', () => {
    const plan = cencalStarter();
    expect(recognizeName(plan, 'MIF_1234567893_ZZTEST COMMUNITY CARE_W_06122026_06122026093000.csv')).toMatchObject({ kind: 'MIF', cadence: { scope: 'additions' }, period: '2026-06-12' });
    expect(recognizeName(plan, 'mif_1234567893_ZZTESTCOMMUNITYCARE_M_062026_06012026093000.CSV')).toMatchObject({ kind: 'MIF', cadence: { scope: 'full' }, period: '2026-06-01' });
    expect(recognizeName(plan, 'PRACTICE_PRTF_1234567893_ZZTEST_062026_06302026.csv')).toMatchObject({ kind: 'ECM_RTF' }); expect(recognizeName(plan, 'members june.csv')).toBeNull();
    expect(matchName('A.B_{NPI}.csv', 'AxB_1234567893.csv')).toBeNull();
    const wrong = zz(); wrong.files.MIF!.fileName = 'MIF_{REGION}.csv'; expect(checkProfile(wrong).join(' ')).toContain('{REGION}');
  });
  it('asks for a new template where the published one is older than the closed loop columns', () => {
    expect(templatesToAskFor(cencalStarter()).map((x) => x.kind)).toEqual(['ECM_RTF']); const done = cencalStarter(); done.status = 'confirmed'; expect(templatesToAskFor(done)).toEqual([]);
  });
  it('reads a plan’s template: its own headers and order, what it adds and what it lacks', () => {
    const cols = columnsOf('OUTREACH'); const t = readTemplate('OUTREACH', { headers: ['Region', cols[1]!.label, 'member client index number', cols[2]!.label.toLowerCase()], rows: [] });
    expect(t.unknown).toEqual([{ header: 'Region', position: 'start' }]); expect(t.packaging.order!.slice(0, 2)).toEqual([cols[1]!.id, cols[0]!.id]); expect(t.packaging.rename![cols[0]!.id]).toBe('member client index number');
    expect(t.missing.map((m) => m.label)).toContain('Outreach Attempt Method');
    const old = columnsOf('ECM_RTF').map((c) => c.label).filter((l) => !/Referral Status|Loop Closure/.test(l)); expect(readTemplate('ECM_RTF', { headers: old, rows: [] })).toMatchObject({ loopMissing: true, unknown: [] });
  });
  it('refuses workbooks with macros and old .xls files', async () => {
    await expect(readTable(Buffer.from('PK\u0003\u0004 xl/vbaProject.bin'), 'file.xlsx')).rejects.toThrow(/macros/);
    await expect(readTable(Buffer.from('x'), 'file.xls')).rejects.toThrow(/\.xls/);
  });
  it('reads and writes CSV with quotes, commas and line breaks, and other delimiters', async () => {
    const rows = [['a', 'b,c', 'say "hi"'], ['line\nbreak', '', '007']];
    expect(parseCsv(writeCsv(rows).toString())).toEqual(rows);
    const piped = await readTable(Buffer.from('A|B\r\n1|2\r\n'), 'file.txt');
    expect(piped).toMatchObject({ headers: ['A', 'B'], rows: [['1', '2']] });
  });
  it('names files from the plan’s pattern', () => {
    const at = new Date('2026-02-25T18:30:05Z');
    expect(fileNameFor('ECM_RTF', cencalStarter().files.ECM_RTF!, { npi: '1234567893', provider: 'ZZTEST Community Care', periodStart: '2026-02-01', producedAt: at, timezone: 'America/Los_Angeles' })).toBe('PRTF_1234567893_ZZTESTCOMMUNITYCARE_022026_02252026.csv');
    expect(fileNameFor('MIF', cencalStarter().files.MIF!, { npi: '1234567893', provider: 'ZZTEST', periodStart: '2026-02-01', producedAt: at, timezone: 'America/Los_Angeles' })).toBe('MIF_1234567893_ZZTEST_M_022026_02252026103005.csv');
    expect(fileNameFor('CS_RTF', { format: 'xlsx' }, { npi: '1234567893', periodStart: '2026-02-01', producedAt: at })).toBe('CS_RTF_1234567893_202602_20260225.xlsx');
  });
});

describe('calendar of expected files', () => {
  it('finds business days', () => {
    expect(nthBusinessDay(2026, 1, 1)).toBe('2026-02-02'); // 1 Feb 2026 is a Sunday
    expect(nthBusinessDay(2026, 4, 1)).toBe('2026-05-01');
    expect(lastBusinessDay(2026, 4)).toBe('2026-05-29'); // 31 May 2026 is a Sunday
  });
  it('lists monthly and weekly dates with the period each covers', () => {
    const monthly = expectedDates({ every: 'month', due: { kind: 'business_day', n: 1 } }, '2026-01-01', '2026-03-31');
    expect(monthly.map((e) => e.due)).toEqual(['2026-01-01', '2026-02-02', '2026-03-02']);
    const lastWeek = expectedDates({ every: 'month', due: { kind: 'last_business_week' }, reports: 'same_month' }, '2026-05-01', '2026-05-31');
    expect(lastWeek).toMatchObject([{ due: '2026-05-29', windowStart: '2026-05-25', periodStart: '2026-05-01', periodEnd: '2026-05-31' }]);
    const fifth = expectedDates({ every: 'month', due: { kind: 'day_of_month', day: 5 }, reports: 'previous_month' }, '2026-03-01', '2026-03-31');
    expect(fifth).toMatchObject([{ due: '2026-03-05', periodStart: '2026-02-01', periodEnd: '2026-02-28' }]);
    const fridays = expectedDates({ every: 'week', due: { kind: 'weekday', weekday: 5 } }, '2026-01-01', '2026-01-31');
    expect(fridays.map((e) => e.due)).toEqual(['2026-01-02', '2026-01-09', '2026-01-16', '2026-01-23', '2026-01-30']);
    expect(expectedDates({ every: 'two_weeks', due: { kind: 'weekday', weekday: 5 } }, '2026-01-01', '2026-01-31').map((e) => e.due)).toEqual(['2026-01-02', '2026-01-16', '2026-01-30']);
    expect(expectedDates({ every: 'as_agreed', due: { kind: 'weekday', weekday: 5 } }, '2026-01-01', '2026-12-31')).toEqual([]);
  });
  it('lists quarterly files, and moves business days by the plan’s own holidays', () => {
    const quarter = { every: 'quarter', quarterMonth: 1, due: { kind: 'day_of_month', day: 15 }, reports: 'previous_month' } as const;
    expect(expectedDates(quarter, '2026-01-01', '2026-12-31').map((e) => [e.due, e.periodStart, e.periodEnd])).toEqual([['2026-01-15', '2025-10-01', '2025-12-31'], ['2026-04-15', '2026-01-01', '2026-03-31'], ['2026-07-15', '2026-04-01', '2026-06-30'], ['2026-10-15', '2026-07-01', '2026-09-30']]);
    expect(cadenceText(quarter)).toBe('Every quarter, in its first month, by the 15th, covering the quarter before');
    expect(expectedDates({ every: 'month', due: { kind: 'business_day', n: 1 } }, '2026-01-01', '2026-01-31', ['2026-01-01']).map((e) => e.due)).toEqual(['2026-01-02']);
    const p = cencalStarter(); p.files.MIF!.cadences = [{ every: 'quarter', due: { kind: 'day_of_month', day: 15 } }]; expect(checkProfile(p).join(' ')).toContain('month of the quarter');
  });
  it('says the timing in words', () => {
    expect(cadenceText({ every: 'month', due: { kind: 'business_day', n: 1 } })).toBe('Every month, on the 1st business day');
    expect(cadenceText({ every: 'week', due: { kind: 'weekday', weekday: 5 } })).toBe('Every week, on Friday');
  });
});

describe('column map conversions', () => {
  it('converts dates, translates codes, joins, splits and fills defaults', () => {
    const source = { First: 'Zed', Last: 'Zztest', Sex: 'Female' };
    expect(transformIn('01/15/2026', [{ type: 'date', format: 'MM/DD/YYYY' }], source)).toEqual({ value: '2026-01-15' });
    expect(transformIn('20260115', [{ type: 'date', format: 'YYYYMMDD' }], source)).toEqual({ value: '2026-01-15' });
    expect(transformIn('13/45/2026', [{ type: 'date', format: 'MM/DD/YYYY' }], source).error).toContain('not a date');
    expect(transformIn('female', [{ type: 'map', table: { Female: 'F', Male: 'M' }, otherwise: 'error' }], source)).toEqual({ value: 'F' });
    expect(transformIn('Other', [{ type: 'map', table: { Female: 'F' }, otherwise: 'error' }], source).error).toContain('translation table');
    expect(transformIn('Other', [{ type: 'map', table: { Female: 'F' }, otherwise: 'blank' }], source)).toEqual({ value: '' });
    expect(transformIn('Zed', [{ type: 'concat', headers: ['last'], separator: ' ' }], source)).toEqual({ value: 'Zed Zztest' });
    expect(transformIn('Zztest, Zed', [{ type: 'split', separator: ',', index: 2 }], source)).toEqual({ value: 'Zed' });
    expect(transformIn('', [{ type: 'default', value: 'active' }], source)).toEqual({ value: 'active' });
    expect(transformIn('(805) 555-0100', [{ type: 'digits' }], source)).toEqual({ value: '8055550100' });
  });
  it('reverses them for export', () => {
    expect(transformOut('2026-01-15', [{ type: 'date', format: 'MM/DD/YYYY' }])).toBe('01/15/2026');
    expect(transformOut('F', [{ type: 'map', table: { Female: 'F' } }])).toBe('Female');
  });
});
