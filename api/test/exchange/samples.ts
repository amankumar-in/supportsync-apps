// Fictional rows for each statewide file. Every person, organization and number is invented
// (names start ZZTEST). The values pass DHCS's rules, including the conditional cases.
import { codesOf, col, columnsOf, type FileKind } from '../../src/modules/exchange/schema.js';
import type { Row } from '../../src/modules/exchange/validate.js';

const FAKE: Record<string, string> = {
  cin: '90000001A', text: 'ZZTEST', name_lft: 'Zztestperson, Zed, Coordinator', email: 'zz.test@example.invalid', date: '01/15/2026', date_or_zero: '00/00/0000',
  date_numeric_or_slash: '01312026', period: '01/01/2026.01/31/2026', phone10: '8055550100', phone10_or_zero: '0000000000', phone_digits: '8055550100', ext6: '12', zip: '93454',
  npi: '1234567893', int: '2', ind10: '0', ind10na: 'NA', ind1: '0', code834: 'ZZTEST-LANG', code_encounter: 'ZZTEST-CODE', text250: 'ZZTEST comment',
};

/** A row with every required and optional value filled; n makes the member distinct. */
export function baseRow(kind: FileKind, n = 1): Row {
  const row: Row = {};
  for (const c of columnsOf(kind)) {
    if (c.requirement !== 'Yes' && c.requirement !== 'Optional') continue;
    row[c.id] = c.format === 'code' ? codesOf(c.codes!)[0]!.code : FAKE[c.format]!;
  }
  const cin = `9000000${n}A`.slice(-9);
  for (const c of columnsOf(kind)) if (c.format === 'cin') row[c.id] = cin;
  const set = (label: string, value: string) => { try { row[col(kind, label)] = value; } catch { /* not in this file */ } };
  set('Member First Name', `Zztest${'ABCDEFGHIJ'[n % 10]}`);
  set('Member Last Name', `Zztestfamily${'KLMNOPQRST'[n % 10]}`);
  set('Member Date of Birth (MM/DD/YYYY)', `0${(n % 9) + 1}/1${n % 10}/19${60 + (n % 30)}`);
  return row;
}

export const mifRow = (n: number, overrides: Record<string, string> = {}): Row => {
  const row = baseRow('MIF', n);
  row[col('MIF', 'Member Primary Phone Number')] = `805555${String(1000 + n)}`;
  row[col('MIF', 'Member Residential Address')] = `${n} ZZTEST Way`;
  row[col('MIF', 'Member Residential City')] = 'Santa Maria';
  row[col('MIF', 'Member Assignment to ECM Provider (MM/DD/YYYY)')] = '01/05/2026';
  row[col('MIF', 'Member ECM Authorization Number')] = `W${String(1000000 + n)}`;
  row[col('MIF', 'ECM Benefit Authorization Effective Date by MCP (MM/DD/YYYY)')] = '01/05/2026';
  row[col('MIF', 'ECM Benefit Authorization End Date (MM/DD/YYYY)')] = '01/04/2027';
  row[col('MIF', 'ECM Population(s) of Focus: Adult – Individuals at Risk for Avoidable Hospital or ED Utilization')] = '1';
  row[col('MIF', 'Member’s Managed Care Plan')] = 'ZZTEST Plan';
  for (const [label, value] of Object.entries(overrides)) row[col('MIF', label)] = value;
  return row;
};

export const csAuthRow = (n: number, service: string, status: '1' | '2' | '3' | '4', overrides: Record<string, string> = {}): Row => {
  const row = baseRow('CS_AUTH', n);
  row[col('CS_AUTH', `Community Supports service(s) the Member has been referred to for authorization: ${service}`)] = '1';
  row[col('CS_AUTH', 'Referral Authorization Status')] = status;
  row[col('CS_AUTH', 'Member Phone Number')] = `805555${String(2000 + n)}`;
  row[col('CS_AUTH', 'Authorization Number')] = `ZZAUTH${n}`;
  if (status === '1') {
    row[col('CS_AUTH', 'Authorization Effective Date (MM/DD/YYYY)')] = '01/20/2026';
    row[col('CS_AUTH', 'Authorization End Date (MM/DD/YYY)')] = '07/19/2026';
    for (const c of columnsOf('CS_AUTH')) if (c.table === 'T3' && c.requirement === 'Conditional') row[c.id] = c.format === 'code' ? codesOf(c.codes!)[0]!.code : FAKE[c.format]!;
  }
  if (status === '4') row[col('CS_AUTH', 'Denial Reason Code')] = '3';
  for (const [label, value] of Object.entries(overrides)) row[col('CS_AUTH', label)] = value;
  return row;
};

/** Rows covering the conditional rules of each file, as in the reference workbook pairs. */
export function sampleRows(kind: FileKind): Row[] {
  const set = (row: Row, label: string, value: string) => { row[col(kind, label)] = value; return row; };
  const a = baseRow(kind, 1);
  const b = baseRow(kind, 2);
  if (kind === 'MIF') {
    set(a, 'Member Homelessness Indicator', '1'); set(a, 'Member Residential Address', 'No fixed current address'); set(a, 'Member Mailing Address', 'No fixed current address');
    set(b, 'Member Homelessness Indicator', '1'); set(b, 'ECM Population(s) of Focus: Adult – Nursing Facility Residents Transitioning to Community', '1');
    set(b, 'Name of Skilled Nursing Facility', 'ZZTEST Fictional SNF'); set(b, 'Skilled Nursing Facility Phone Number', '8055550102');
  } else if (kind === 'ECM_RTF') {
    set(a, 'Member New Address Indicator', '1'); set(a, 'Member Residential Address', '1 ZZTEST Way'); set(a, 'Member Residential City', 'ZZTEST City'); set(a, 'Member Residential Zip Code', '93454');
    set(b, 'Referral Status', '5'); set(b, 'Reason for Referral Loop Closure', '3'); set(b, 'Member Homelessness Indicator', '1');
  } else if (kind === 'CS_AUTH') {
    return [csAuthRow(1, 'Housing Deposits', '1', { 'Member Homelessness Indicator': '1', 'Member Residential Address': 'HOMELESS' }), csAuthRow(2, 'Respite Services', '4')];
  } else if (kind === 'CS_RTF') {
    set(a, 'Community Supports services the Member is receiving: Transitional Rent', '1'); set(a, 'Household Size', '0'); set(a, 'Transitional Rent Population of Focus (POF)', '4');
    set(b, 'Current Status of Member Engagement', '4'); set(b, 'Discontinuation Reason Code', '13'); set(b, 'Referral Status', '5'); set(b, 'Reason for Referral Loop Closure', '3');
  } else {
    set(b, 'Outreach Attempt Method', 'Telephonic/electronic'); set(b, 'Provider Type', '2');
  }
  return [a, b];
}
