// Matching against the official exclusion lists, reading their files, and the decisions behind a check. Every person is fictional.
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { borrowBirthDates, byFullName, checkPerson, csvFromZip, keysOf, keysToFind, lastNameForms, ListProblem, loadList, makeList, recordCode, searchList, type ListRecord, type Person, type Source } from '../../src/modules/workforce/exclusions/lists.js';
import { credentialCheck, hiringStatus, keyReminderDue, needsReview, whyNotHandCheck, whyNotReview, type SavedCheck } from '../../src/modules/workforce/exclusions/rules.js';
import { getOig, getSam, samFileName } from '../../src/modules/workforce/exclusions/sources.js';
import { CATALOG, catalogItem } from '../../src/modules/workforce/lookups/catalog.js';
import { readPageWords as read, toIso } from '../../src/modules/workforce/lookups/read-page.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const HEAD = 'LASTNAME,FIRSTNAME,MIDNAME,BUSNAME,GENERAL,SPECIALTY,UPIN,NPI,DOB,ADDRESS,CITY,STATE,ZIP,EXCLTYPE,EXCLDATE,REINDATE,WAIVERDATE,WVRSTATE';
const row = (last: string, first: string, o: { npi?: string; dob?: string; since?: string } = {}) => [last, first, '', '', 'OTHER', 'AIDE', '', o.npi ?? '0000000000', o.dob ?? '', '1 MAIN ST', 'RENO', 'NV', '89501', '1128a1', o.since ?? '20200101', '00000000', '00000000', ''].map((x) => `"${x}"`).join(',');
const csv = [HEAD, row('SAMPLEWOOD', 'OMAR', { dob: '19800215' }), row('RIVERSTONE', 'NIA'), row("O'TESTER", 'JOSE', { npi: '1999999999' }), row('QUILLFORD', 'MARISSA', { dob: '19700101' })].join('\r\n');
const enc = (s: string) => new TextEncoder().encode(s); const at = new Date('2026-12-27T18:00:00Z'); const by = { importedBy: 'x', importedAt: 'x' };
const load = (source: Source, text: string | Uint8Array, o: { fileName?: string; sourceDate?: string; lastCount?: number; lastDate?: string } = {}) => { const l = loadList(source, { bytes: typeof text === 'string' ? enc(text) : text, fileName: o.fileName ?? 'UPDATED.csv', ...(o.sourceDate ? { sourceDate: o.sourceDate } : {}) }, { ...by, ...o }); return makeList(source, l.records, l.version); };
const rec = (o: Partial<ListRecord>): ListRecord => ({ last: 'SAMPLEWOOD', first: 'OMAR', middle: '', aka: '', dob: null, npi: null, city: 'RENO', state: 'NV', business: '', address: '', work: '', reason: '', since: null, ...o }) as ListRecord;
const list = (source: Source, records: ListRecord[], sourceDate = '2026-12-26T12:00:00Z') => makeList(source, records, { fileName: 'x', downloadName: 'x', sourceDate, lastModified: null, importedAt: 'x', importedBy: 'x', fingerprint: 'x', records: records.length });
const oig = load('oig', csv, { sourceDate: '2026-12-10T14:38:09Z' }); const lists = { oig, sam: list('sam', []), medical: list('medical', []) };
const p = (o: Partial<Person>): Person => ({ first: '', last: '', ...o }) as Person; const run = (o: Partial<Person>, l: any = lists, when = at) => checkPerson(p(o), l, when); const hits = (o: Partial<Person>, l = oig) => searchList(p(o), l).length;
const SAM = 'Classification,Name,First,Middle,Last,City,State / Province,NPI,Exclusion Type,Active Date,Cross-Reference\nIndividual,,OMAR,,SAMPLEWOOD,RENO,NV,,Ineligible,01/02/2020,';
const MED = 'Last Name,First Name,Middle Name,A/K/A,Address,Provider Type,License Number,Provider Number,Date of Suspension\nSAMPLEWOOD,OMAR,,,1 MAIN ST,AIDE,,,1/2/2020';

describe('searching a name', () => {
  it('finds nobody on all three lists', () => expect(run({ first: 'Nia', last: 'Newhire' }).map((r) => r.result)).toEqual(['no_match', 'no_match', 'no_match']));
  it('gives a match to a person, also with another date of birth', () => { const r = run({ first: 'Omar', last: 'Samplewood', dob: '1991-05-05' })[0]!; expect(r.result).toBe('possible_match'); expect(r.matches[0]!.birthDate).toBe('different'); });
  it('finds former, hyphenated, accented, shortened and misspelled names', () => {
    for (const x of [{ first: 'Nia', last: 'Newhire', formerNames: [{ last: 'Riverstone' }] }, { first: 'Nia', last: 'Newhire-Riverstone' }, { first: 'Nia', last: 'Riverstone Newhire' }, { first: ' josé ', last: 'O’Tester Jr.' }, { first: 'O', last: 'Samplewood' }, { first: 'Marisa', last: 'Quillford' }]) expect(hits(x), JSON.stringify(x)).toBe(1);
    expect(lastNameForms('de la Cruz')).toEqual(['DELACRUZ', 'CRUZ']);
  });
  it('finds the same NPI under another name, and never one of zeros', () => { expect(hits({ first: 'Someone', last: 'Else', npi: '1999999999' })).toBe(1); expect(hits({ first: 'Someone', last: 'Else', npi: '0000000000' })).toBe(0); });
  it('never says no match without a current list or a full name', () => {
    expect(run({ first: 'Nia', last: 'Newhire' }, { ...lists, medical: undefined })[2]!.result).toBe('could_not_check'); expect(run({ first: '', last: 'Newhire' })[0]!.result).toBe('could_not_check');
    expect(run({ first: 'Nia', last: 'Newhire' }, { ...lists, oig: load('oig', csv, { sourceDate: '2026-10-01T00:00:00Z' }) })[0]!.result).toBe('could_not_check');
  });
  it('finds the same people from the few entries that the database gives back', () => {
    for (const x of [{ first: 'Omar', last: 'Samplewood' }, { first: 'Jose', last: "O'Tester" }, { first: 'Zed', last: 'Nobody', npi: '1999999999' }, { first: 'Nia', last: 'Other', formerNames: [{ last: 'Riverstone' }] }, { first: 'Zed', last: 'Nobody' }]) {
      const all = loadList('oig', { bytes: enc(csv), fileName: 'UPDATED.csv' }, by); const want = keysToFind(p(x)); const few = makeList('oig', all.records.filter((r) => keysOf(r).some((k) => want.includes(k))), all.version); expect(searchList(p(x), few)).toEqual(searchList(p(x), oig));
    }
  });
  it('finds entries without a usable last name, other letters and a middle name in use as first name', () => {
    const odd = list('sam', [rec({ first: 'OMAR SAMPLEWOOD', last: '' }), rec({ first: 'RIVERSTONE', last: 'JR.' })]); expect(hits({ first: 'Omar', last: 'Samplewood' }, odd)).toBe(1); expect(hits({ first: 'Nia', last: 'Riverstone' }, odd)).toBe(1); expect(hits({ first: 'Zed', last: 'Nobody' }, odd)).toBe(0);
    const l = list('oig', [rec({ first: 'NIA', middle: 'JORDAN', last: 'BJORNSON' })]); expect(hits({ first: 'Nia', last: 'Bjørnson' }, l)).toBe(1); expect(hits({ first: 'Jordan', last: 'Bjornson' }, l)).toBe(1); expect(hits({ first: 'Kai', last: 'Bjornson' }, l)).toBe(0);
    expect(hits({ first: 'Nia', middle: 'Jordan', last: 'Bjornson' }, list('oig', [rec({ first: 'JORDAN', last: 'BJORNSON' })]))).toBe(1);
  });
  it('gives an entry a new code only when the entry changes', () => { expect(recordCode(rec({}))).toBe(recordCode(rec({ dob: '1980-01-01' }))); expect(recordCode(rec({}))).not.toBe(recordCode(rec({ city: 'ELKO' }))); });
});

describe('the files', () => {
  it('refuses a web page, wrong columns, and an empty, short or cut-off file', () => { for (const [t, o] of [['<html>Checking your browser</html>'], ['A,B\n1,2'], [HEAD], [csv, { lastCount: 100 }], [csv.slice(0, -3)]] as Array<[string, any?]>) expect(() => load('oig', t, o), t.slice(0, 20)).toThrow(ListProblem); });
  it('works out the month of a list somebody brought', () => { expect(load('oig', [csv, row('ZEDWICK', 'ANN', { since: '20261220' })].join('\n')).version.sourceDate.slice(0, 10)).toBe('2026-12-10'); expect(load('medical', MED, { fileName: 'suspended-ineligible-list-november-2026.csv' }).version.sourceDate.slice(0, 10)).toBe('2026-11-30'); });
  it('reads the state’s layout with other names, businesses and provider numbers', () => {
    const head = 'Last Name,First Name,Middle Name,"A/K/A-Also Known As\nD/B/A-Doing Business as",Address(es),Provider Type,License Number,Provider Number,Date of Suspension,Active Period\n'; const all = loadList('medical', { bytes: enc(`${head}SAMPLEWOOD,OMAR,N/A,"Pretender, Leo; Madeup, Iris","1 Main St., Fresno, CA 93650",Dentist,N/A,"DEN123456, 1234567893",1/9/2020,Indefinitely effective\nNEWHIRE HOME CARE,N/A,N/A,N/A,N/A,Clinic,N/A,N/A,1/9/2020,Indefinitely effective\n`), fileName: 'november-2026.csv' }, by);
    borrowBirthDates(all.records, byFullName([rec({ city: 'FRESNO', state: 'CA', dob: '1980-02-15' })])); const l = makeList('medical', all.records, all.version);
    expect([{ first: 'Omar', last: 'Samplewood' }, { first: 'Leo', last: 'Pretender' }, { first: 'Leo', last: 'Madeup' }, { first: 'Zed', last: 'Other', npi: '1234567893' }, { first: 'Nia', last: 'Newhire' }].map((x) => hits(x, l))).toEqual([1, 1, 0, 1, 0]); expect(searchList(p({ first: 'Omar', last: 'Samplewood', dob: '1980-02-15' }), l)[0]!.birthDate).toBe('same');
  });
  it('lends a date of birth only for the same name, city and state', () => { const same = rec({}); const other = rec({ city: 'ELKO' }); const twice = rec({ first: 'IRIS' }); borrowBirthDates([same, other, twice], byFullName([rec({ dob: '1980-02-15' }), rec({ first: 'IRIS', dob: '1970-01-01' }), rec({ first: 'IRIS', dob: '1971-01-01' })])); expect([same.dob, other.dob, twice.dob]).toEqual(['1980-02-15', null, null]); });
  it('reads other names on SAM.gov, where both parts must be in the same one', () => {
    const l = load('sam', 'Classification,Name,First,Middle,Last,Cross-Reference,Active Date,NPI,Exclusion Type\nIndividual,,ZED,,OTHERLY,"(also OMAR SAMPLEWOOD, LEO PRETENDER)",01/31/2020,,', { fileName: 'SAM_Exclusions_Public_Extract_V2_26361.CSV' }); expect(l.version.sourceDate.slice(0, 10)).toBe('2026-12-27');
    expect(searchList(p({ first: 'Omar', last: 'Samplewood' }), l)[0]).toMatchObject({ why: 'Listed under another name', record: { since: '2020-01-31' } }); expect(hits({ first: 'Leo', last: 'Samplewood' }, l)).toBe(0);
  });
  it('uses a Medi-Cal list all month, and refuses an older or a wrong one', () => {
    const when = (file: string, day: string) => run({ first: 'Omar', last: 'Samplewood' }, { medical: load('medical', MED, { fileName: file }) }, new Date(day))[2]!.result; expect([when('list-december-2026.csv', '2026-12-02T18:00:00Z'), when('list-december-2026.csv', '2027-02-20T18:00:00Z'), when('list-december-2027.csv', '2026-12-02T18:00:00Z'), when('list-september-2026.csv', '2026-12-02T18:00:00Z')]).toEqual(['possible_match', 'possible_match', 'could_not_check', 'could_not_check']);
    expect(() => load('medical', MED, { fileName: 'november-2026.csv', lastDate: '2026-12-31T20:00:00Z' })).toThrow(/older/); expect(() => load('medical', 'LASTNAME,FIRSTNAME,ADDRESS\nA,B,C', { fileName: 'november-2026.csv' })).toThrow(/wrong file/); expect(() => load('medical', MED, { fileName: 'list.csv' })).toThrow(ListProblem);
  });
});

function zip(name: string, text: string): Uint8Array { // One file, as SAM.gov sends it.
  const n = enc(name); const raw = enc(text); const d = deflateRawSync(raw); const b = Buffer.alloc(30 + n.length + d.length + 46 + n.length + 22); b.writeUInt32LE(0x04034b50, 0); b.writeUInt16LE(8, 8); b.writeUInt16LE(n.length, 26); b.set(n, 30); b.set(d, 30 + n.length); const c = 30 + n.length + d.length; let q = c;
  b.writeUInt32LE(0x02014b50, q); b.writeUInt16LE(8, q + 10); b.writeUInt32LE(d.length, q + 20); b.writeUInt32LE(raw.length, q + 24); b.writeUInt16LE(n.length, q + 28); b.set(n, q + 46); q += 46 + n.length; b.writeUInt32LE(0x06054b50, q); b.writeUInt16LE(1, q + 8); b.writeUInt16LE(1, q + 10); b.writeUInt32LE(46 + n.length, q + 12); b.writeUInt32LE(c, q + 16); return new Uint8Array(b);
}
describe('fetching', () => {
  const reply = (status: number, body: any = '', headers = {}) => new Response(status === 304 ? null : body, { status, headers }); const never = async () => { throw new Error('must not ask'); };
  it('takes OIG’s file with its official date, and nothing when it did not change', async () => {
    expect(await getOig('Thu, 10 Dec 2026 14:38:09 GMT', async () => reply(304))).toBeNull(); expect((await getOig(null, async () => reply(200, 'x', { 'last-modified': 'Thu, 10 Dec 2026 14:38:09 GMT' })))!.sourceDate).toBe('2026-12-10T14:38:09.000Z');
    await expect(getOig(null, async () => reply(503))).rejects.toThrow(/503/); await expect(getOig(null, async () => { throw new TypeError('fetch failed'); })).rejects.toBeInstanceOf(ListProblem);
  });
  it('names SAM.gov’s file by the day, and falls back to the day before', async () => {
    expect(['2026-12-27T18:00:00Z', '2026-01-01T18:00:00Z', '2028-12-31T18:00:00Z'].map((d) => samFileName(new Date(d)).slice(-9, -4))).toEqual(['26361', '26001', '28366']); const asked: string[] = []; const f = (await getSam('made-up-key', at, null, async (u: any) => { asked.push(String(u)); return asked.length === 1 ? reply(400) : reply(200, zip('SAM_Exclusions_Public_Extract_V2_26360.CSV', SAM)); }))!;
    expect(asked).toHaveLength(2); const l = loadList('sam', f, by); expect(l.version.sourceDate.slice(0, 10)).toBe('2026-12-26'); expect(run({ first: 'Omar', last: 'Samplewood' }, { sam: makeList('sam', l.records, l.version) })[1]!.result).toBe('possible_match'); expect(await getSam('x', new Date('2026-12-26T18:00:00Z'), l.version.downloadName, never)).toBeNull();
  });
  it('asks SAM.gov three times at most, and no error carries the key', async () => {
    let n = 0; const told = async (get: any) => getSam('SECRET1', at, null, get).then(() => '', (e: Error) => `${e.stack}${String(e.cause)}`); expect(await told(async () => { n++; return reply(400); })).not.toContain('SECRET1'); expect(n).toBe(3); expect(await told(async (u: string) => { throw new Error(u); })).not.toContain('SECRET1'); expect(await told(async () => reply(403))).toContain('refused the key');
  });
  it('refuses a damaged ZIP and a web page', () => { expect(() => csvFromZip(new Uint8Array(100))).toThrow(ListProblem); expect(() => load('sam', zip('a.csv', SAM).slice(0, -30), { fileName: 'x_26361.zip' })).toThrow(ListProblem); expect(() => load('sam', '<html>', { fileName: 'x_26361.csv' })).toThrow(ListProblem); });
});

describe('the decisions', () => {
  const c = (l: Source, result: SavedCheck['result'] = 'no_match', day = '2026-12-01', more: Partial<SavedCheck> = {}): SavedCheck => ({ list: l, result, proofId: 'p', checkedAt: day, ...more }); const all = [c('oig'), c('sam'), c('medical')];
  it('clears only with all lists and their proof', () => { expect(hiringStatus(all)).toBe('clear'); for (const x of [all.slice(1), [...all.slice(1), c('oig', 'no_match', '2026-12-01', { proofId: null })], [...all.slice(1), c('oig', 'could_not_check')]]) expect(hiringStatus(x)).toBe('not_finished'); });
  it('holds for a match, and no later clean check lifts it', () => { expect(hiringStatus([c('oig', 'possible_match', '2026-11-01'), ...all])).toBe('on_hold'); expect(hiringStatus([c('oig', 'confirmed_match', '2026-11-01'), ...all])).toBe('blocked'); const n = c('oig', 'not_a_match', '2026-12-02'); expect(hiringStatus([...all, n])).toBe('not_finished'); expect(hiringStatus([...all, { ...n, reviewedBy: 'hr', note: 'Another date of birth' }])).toBe('clear'); });
  it('asks a reviewer for the right to do it, a reason and, when it is needed, the page', () => {
    const k = { personId: 'nia', list: 'oig' as Source, result: 'possible_match' as const }; const r: any = { result: 'not_a_match', note: 'Different person', reviewerId: 'hr', canManage: true, isDirector: false, matches: [{ birthDate: 'different' }], pages: 0 };
    expect(whyNotReview(k, r)).toBeNull(); expect(whyNotReview(k, { ...r, reviewerId: 'nia' })).toMatch(/your own/); expect(whyNotReview(k, { ...r, note: ' ' })).toMatch(/Reason/); expect(whyNotReview(k, { ...r, canManage: false })).toMatch(/permission/); expect(whyNotReview({ ...k, result: 'no_match' }, r)).toMatch(/already/);
    const un = { ...r, matches: [{ birthDate: 'unknown' }] }; expect(whyNotReview(k, un)).toMatch(/Add the page/); expect(whyNotReview(k, { ...un, pages: 1 })).toBeNull(); expect(whyNotReview({ ...k, list: 'sam' }, un)).toBeNull(); expect(whyNotReview({ ...k, list: 'sam' }, { ...r, matches: [{ birthDate: 'same' }] })).toMatch(/Add the page/);
    const done = { ...k, result: 'confirmed_match' as const }; expect(whyNotReview(done, r)).toMatch(/director/); expect(whyNotReview(done, { ...r, isDirector: true })).toBeNull();
  });
  it('takes a check by hand only with a page for each name', () => { const h = (m: object) => whyNotHandCheck({ list: 'oig', result: 'no_match', personId: 'nia', checkerId: 'hr', names: 1, pages: 1, ...m }); expect(h({})).toBeNull(); expect(h({ result: 'possible_match', names: 2 })).toBeNull(); for (const bad of [{ pages: 0 }, { checkerId: 'nia' }, { list: 'medical' }, { result: '' }, { names: 2 }]) expect(h(bad), JSON.stringify(bad)).toBeTruthy(); });
  it('does not ask again about an entry HR settled', () => { const m = [{ birthDate: 'unknown' as const }]; expect(needsReview(m, ['r1'], new Set(['r1']))).toBe(false); expect(needsReview(m, ['r2'], new Set(['r1']))).toBe(true); expect(needsReview([{ birthDate: 'same' }], ['r1'], new Set(['r1']))).toBe(true); });
  it('reminds of the key on day 75 and every three days', () => expect([74, 75, 76, 78].map((n) => keyReminderDue('2026-01-01', new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10)))).toEqual([false, true, false, true]));
});

describe('licenses and certifications', () => {
  const who = { today: '2026-12-27', checkerId: 'hr', personId: 'nia' }; const c = (key: string, x: object = {}, w = who): any => credentialCheck(catalogItem(key)!, { answer: 'current', number: '123456', expires: '2027-12-31', pages: 1, ...x }, w);
  it('is current only with the page, the number and the date', () => {
    expect(c('rn').state).toBe('current'); expect(c('rn', { pages: 0 }).state).toBe('missing_evidence'); for (const bad of [{ number: '' }, { expires: '' }, { expires: '2026-12-26' }, { answer: '' }]) expect(c('rn', bad).error, JSON.stringify(bad)).toBeTruthy(); expect(c('rn', { expires: '2026-12-27' }).state).toBe('current'); expect(c('rn', {}, { ...who, checkerId: 'nia' }).error).toMatch(/your own/);
    expect([c('rn', { answer: 'expired', expires: '2026-01-01' }).state, c('rn', { answer: 'discipline' }).state, c('rn', { answer: 'not_found' }).state]).toEqual(['expired', 'hr_review', 'not_found']); expect(c('sud').state).toBe('missing_evidence'); expect(c('sud', { pages: 2 }).state).toBe('current'); expect(c('npi', { expires: '' }).state).toBe('current'); expect(c('npi', { answer: 'discipline' }).error).toBeTruthy();
  });
  it('keeps a date and never a file for TB tests, fingerprints and background checks', () => { for (const k of ['tb', 'finger', 'back']) { expect(c(k, { done: '2026-12-01', pages: 0 }).state).toBe('done'); expect(c(k, { done: '2026-12-01', pages: 1 }).error).toBeTruthy(); expect(c(k, { done: '2027-01-01', pages: 0 }).error).toBeTruthy(); } });
  it('has every credential with its own steps and a safe address', () => { expect(CATALOG).toHaveLength(43); expect(new Set(CATALOG.map((i) => i.key)).size).toBe(43); for (const i of CATALOG) { expect(i.steps).toBeTruthy(); if (i.kind === 'lookup') { expect(i.links.length).toBeGreaterThan(0); expect(i.links.every((l) => l.url.startsWith('https://'))).toBe(true); } else expect(i.links).toEqual([]); } });
});

describe('reading a license page', () => {
  const who = { first: 'Blake', last: 'Biller', formerNames: ['Sample'] };
  it('reads dates as pages write them', () => { for (const [a, b] of [['May 31, 2027', '2027-05-31'], ['MAY 31 2027', '2027-05-31'], ['5/31/2027', '2027-05-31'], ['05/31/27', '2027-05-31'], ['2027-05-31', '2027-05-31'], ['05/2028', '2028-05-31'], ['February 2028', '2028-02-29'], ['13/40/2027', ''], ['02/30/2027', '']]) expect(toIso(a!), a).toBe(b); });
  it('takes the number, date and status from a page, a card and a table', () => {
    expect(read('LICENSE NUMBER: 123456 LICENSE TYPE: REGISTERED NURSE\nNAME: BILLER, BLAKE\nLICENSE STATUS: CURRENT\nEXPIRATION DATE: MAY 31, 2027\nISSUANCE DATE: JANUARY 1, 2020', who, 'Registered Nurse - RN')).toEqual({ number: '123456', expires: '2027-05-31', status: 'CURRENT', name: true, many: false, otherType: '' });
    expect(read('Name\nBlake Biller\nLicense Number\nLCSW 99887\nExpiration Date\n12/31/2027', who)).toMatchObject({ number: '99887', expires: '2027-12-31' }); expect(read('BLS Provider\nBlake Biller\neCard Code 215512345678\nRenew By 05/2028', who)).toMatchObject({ number: '215512345678', expires: '2028-05-31' }); expect(read('NPI: 1234567890\nBLAKE BILLER\nStatus: Active', who).number).toBe('1234567890');
    expect(read('Certification Number Name County Issuance Date Expiration Date Status\nPS-10234 Blake Biller Kern 01/02/2026 01/02/2028 Active\nPS-10999 Other Person Kern 01/02/2026 01/02/2029 Active', who)).toMatchObject({ number: 'PS-10234', expires: '2028-01-02', status: 'Active' }); expect(read('Name ID Expiration Date Issuance Date\nBlake Biller 55512 01/02/2028 01/02/2026', who).expires).toBe('2028-01-02');
  });
  it('takes only the person’s own result, and nothing when two fit', () => {
    expect(read('Name: BILLER, BRYCE\nLicense Number: 111111\nExpiration Date: May 1, 2026\nName: BILLER, BLAKE\nLicense Number: 222222\nExpiration Date: May 31, 2027', who)).toMatchObject({ number: '222222', expires: '2027-05-31' });
    for (const t of ['Name: BILLER, BLAKE\nLicense Number: 111111\nName: BILLER, BLAKE\nLicense Number: 222222', 'License Number: 111111\nLicense Number: 222222']) expect(read(t, who)).toMatchObject({ many: true, number: '' });
  });
  it('notices another person and another license, and reads nothing out of nothing', () => {
    expect(read('NAME: OTHER, PERSON\nLICENSE NUMBER: 123456', who).name).toBe(false); expect(read('Name: SAMPLE, BLAKE', who).name).toBe(true); expect(read('License Type: Vocational Nurse\nLicense Number: 123456', who, 'Registered Nurse - RN').otherType).toBe('Vocational Nurse'); expect(read('License Type: Associate Clinical Social Worker', who, 'Licensed Clinical Social Worker').otherType).toBeTruthy();
    expect(read('License Number: 123456\nIssue Date: 1/1/2020', who).expires).toBe(''); for (const t of ['', null, '~~ %% ..', 'No results found for Blake Biller']) expect(read(t, who)).toMatchObject({ number: '', expires: '', many: false });
  });
});
