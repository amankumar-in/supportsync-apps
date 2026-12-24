// What leaves with a claim or instead of a file: plan and county invoices as workbooks, attachments with their control numbers, the payer's own
// separators and taxonomy placement, and signature wording on a printed claim. Runs only against a throwaway database; everything is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('claim outputs', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let inv: typeof import('../../src/modules/billing/claim-invoice.js'); let table: typeof import('../../src/modules/exchange/table.js'); let register: typeof import('../../src/modules/billing/route-register.js');
  beforeAll(async () => { t = await billingAgency(url!); inv = await import('../../src/modules/billing/claim-invoice.js'); table = await import('../../src/modules/exchange/table.js'); register = await import('../../src/modules/billing/route-register.js'); }, 180_000);
  afterAll(async () => { await t?.end(); });
  const day = '2026-12-01';
  const book = async (id: string) => { const out = await inv.invoiceWorkbook(t.ctx, id, async (c) => ({ doc: await t.claims.buildClaimDoc(t.ctx, c), lines: await t.claims.linesAsSent(t.ctx, c), member: await t.claims.invoiceMember(t.ctx, c) }), day); return { name: out.name, first: await table.readTable(out.file, out.name, { sheet: 'Invoice' }), out }; };
  const file = async (claimId: string, name: string) => { const files = await import('../../src/modules/documents/files.js'); const d = await files.createDocumentFromBuffer(t.ctx, Buffer.from(`ZZTEST ${name}`), { name, mime: 'text/plain' } as never); await files.linkDocument(t.ctx, d.id, 'claim', claimId); return d.id; };

  it('makes one invoice per member, day and provider, with every DHCS element as text, and gives out the sent one unchanged', async () => {
    const route = await t.useRoute(t.payer.id, 'invoice'); expect(register.approvalGaps({ ...route, acceptance_evidence: null }).join()).toContain('written confirmation');
    const m = await t.member(); await t.engine.updateRecord(t.ctx, 'member', m.member.id, { no_fixed_address: true }, { system: true });
    const a = await t.signedNote(m.member.id); const b = await t.signedNote(m.member.id, { service_date: '2026-11-04' });
    const built = await t.claims.buildClaims(t.ctx, { lineIds: [a.line!.id, b.line!.id] }); expect(built.claims).toHaveLength(2);
    const claim = await t.claims.approveClaim(t.approver, built.claims[0]!.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' }); expect((await t.claims.claimDetail(t.ctx, claim.id)).way.way).toBe('invoice');
    const draft = await book(claim.id); expect(draft.first.headers).toEqual(inv.DHCS_ELEMENTS); expect(inv.DHCS_ELEMENTS.slice(0, 3)).toEqual(['Billing Provider National Provider Identifier (NPI)', 'Billing Provider Tax Identification Number (TIN)', 'Billing Provider Name']);
    const { submission } = await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'invoice', confirmation: 'ZZTEST emailed' }); const sent = await book(claim.id); const cell = (h: string) => sent.first.rows[0]![sent.first.headers.indexOf(h)];
    expect(cell('Invoice Number')).toMatch(/^0\d{9}$/); expect(cell('Invoice Amount')).toBe(Number(claim.total_charge).toFixed(2)); expect(['0', '1']).toContain(cell('Member Homelessness Indicator')); expect((await table.readTable(sent.out.file, 'x.xlsx', { sheet: 'Layout' })).rows[0]![0]).toBe('DHCS default layout, not a plan template'); expect(submission.file_sha256).toBeTruthy();
    // The plan's own template: renamed and reordered, one column added, none left out.
    const columns = [...inv.DHCS_ELEMENTS].reverse().map((element) => ({ element, label: `ZZ ${element}` })); const template = { name: 'ZZTEST plan template', confirmed_on: '2026-02-01', reference: 'ZZTEST email 2026-02-01', columns: [...columns, { label: 'Vendor', value: '0042' }] };
    await expect(register.saveRoute(t.ctx, route.id, { invoice_template: { ...template, columns: columns.slice(1) } })).rejects.toThrow('not leave it out');
    await register.saveRoute(t.ctx, route.id, { invoice_template: template }); await register.approveRoute(t.approver, route.id);
    const second = await t.claims.approveClaim(t.approver, built.claims[1]!.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' }); const own = await book(second.id); expect(own.first.headers.at(-1)).toBe('Vendor'); expect(own.first.rows[0]!.at(-1)).toBe('0042');
    expect((await book(claim.id)).first.headers).toEqual(inv.DHCS_ELEMENTS);
  });

  it('refuses an invoice for two days, and writes a county invoice in the contract’s own format', async () => {
    await t.useRoute(t.payer.id, 'direct_edi'); const m = await t.member(); const a = await t.signedNote(m.member.id); const b = await t.signedNote(m.member.id, { service_date: '2026-11-04' });
    const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [a.line!.id, b.line!.id] })).claims[0]!; await t.useRoute(t.payer.id, 'invoice'); await t.claims.approveClaim(t.approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' });
    await expect(t.claims.recordManualSubmission(t.approver, claim.id, { route: 'invoice', confirmation: 'ZZTEST' })).rejects.toThrow('one day');
    const format = { name: 'ZZTEST county', reference: 'ZZTEST contract 12, exhibit B', columns: [{ value: 'service_date', label: 'Date' }, { value: 'member_name', label: 'Client' }, { value: 'attendance', label: 'Attendance' }, { value: 'minutes', label: 'Minutes' }, { value: 'amount', label: 'Amount' }] };
    await expect(t.act(t.ctx, 'set_county_invoice_format', { contract_id: t.contract.id, format: { ...format, columns: format.columns.slice(0, 4) } })).rejects.toThrow('amount column'); await t.act(t.ctx, 'set_county_invoice_format', { contract_id: t.contract.id, format });
    const { first } = await book(claim.id); expect(first.headers).toEqual(['Date', 'Client', 'Attendance', 'Minutes', 'Amount']); expect(first.rows).toHaveLength(3); expect(first.rows[0]).toEqual(['11/03/2026', expect.stringContaining('Zztest'), 'Attended', '38', expect.stringMatching(/\.\d\d$/)]); expect(first.rows[2]![4]).toBe(Number(claim.total_charge).toFixed(2));
    expect((await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'invoice', confirmation: 'ZZTEST' })).claim.status).toBe('submitted');
    // Under a county format a new claim is an invoice, whatever the payer's usual way is.
    await t.useRoute(t.payer.id, 'direct_edi'); const next = await t.approvedClaim(); expect(next.claim.form).toBe('invoice'); await expect(t.claims.createBatch(t.approver, { claimIds: [next.claim.id] })).rejects.toThrow();
    await t.act(t.ctx, 'set_county_invoice_format', { contract_id: t.contract.id, format: null }); await t.sql("update o_payer_contract set claim_form = '837p' where id = $1", [t.contract.id]);
    // A claim made for an electronic file before the county's format was on the contract stays out of the file too, and becomes an invoice when it is checked as a draft.
    const before = await t.approvedClaim(); expect(before.claim.form).toBe('837p'); await t.act(t.ctx, 'set_county_invoice_format', { contract_id: t.contract.id, format });
    await expect(t.claims.createBatch(t.approver, { claimIds: [before.claim.id] })).rejects.toThrow('accepts only its own invoice');
    await t.claims.returnToDraft(t.approver, before.claim.id, 'ZZTEST county format'); expect((await t.claims.scrub(t.ctx, before.claim.id)).claim.form).toBe('invoice');
    await t.act(t.ctx, 'set_county_invoice_format', { contract_id: t.contract.id, format: null }); await t.sql("update o_payer_contract set claim_form = '837p' where id = $1", [t.contract.id]);
  });

  it('reads units and the invoice decision of each class from the county referral', async () => {
    const m = await t.member(); const files = await import('../../src/modules/documents/files.js'); const paper = await files.createDocumentFromBuffer(t.ctx, Buffer.from('ZZTEST county letter'), { name: 'ZZTEST county letter.txt', mime: 'text/plain' } as never);
    const classes = await t.make('program', { name: 'ZZTEST county classes', type: 'capts', status: 'active' }); const referral = await t.make('county_authorization', { member_id: m.member.id, program_id: classes.id, payer_id: t.payer.id, service: 'parenting_class', source: 'ZZTEST', received_at: '2026-10-30T18:00:00Z', people: 'ZZTEST', units: 6, start_date: '2026-11-01', end_date: '2026-12-31', document_id: paper.id, referral_number: 'ZZ-1' });
    await t.act(t.ctx, 'accept_county_referral', { id: referral.id, confirmed: ['service', 'people', 'dates', 'units'] });
    const calendar = await t.make('calendar', { name: 'ZZTEST classes', type: 'team' });
    const klass = async (on: string, attendance: string) => (await t.make('calendar_event', { title: `ZZTEST class ${on}`, kind: 'appointment', calendar_id: calendar.id, is_group: true, program_id: classes.id, start_at: `${on}T19:00:00Z`, end_at: `${on}T20:00:00Z`, status: 'completed', roster: [{ member_id: m.member.id, status: 'enrolled', attendance, added_at: '2026-11-01T00:00:00Z' }] })).id;
    const came = await klass('2026-11-03', 'attended'); const missed = await klass('2026-11-10', 'absent'); const unlisted = await klass('2026-11-12', 'excused');
    const set = (event_id: string, more: object) => t.act(t.ctx, 'set_county_session', { id: referral.id, event_id, ...more });
    const { line } = await t.signedNote(m.member.id); await t.engine.updateRecord(t.ctx, 'service_line', line!.id, { calendar_event_id: came }, { system: true });
    const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [line!.id] })).claims[0]!; const check = async () => (await t.claims.scrub(t.ctx, claim.id)).errors.map((e) => e.code).filter((c) => c.startsWith('county_'));
    // Nothing is decided yet, and the contract has no format of the county.
    expect(await check()).toEqual(['county_undecided', 'county_format']); await expect(t.claims.approveClaim(t.approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' })).rejects.toThrow('no decision on units');
    const format = { name: 'ZZTEST county', reference: 'ZZTEST contract 12', columns: [{ value: 'service_date', label: 'Date' }, { value: 'attendance', label: 'Attendance' }, { value: 'units', label: 'Units' }, { value: 'amount', label: 'Amount' }] };
    await t.act(t.ctx, 'set_county_invoice_format', { contract_id: t.contract.id, format }); await t.useRoute(t.payer.id, 'invoice');
    await set(came, { units: Number(line!.units) + 1, invoice: false }); expect(await check()).toEqual(['county_not_invoiced']); await set(came, { invoice: true }); expect(await check()).toEqual(['county_units']); await set(came, { units: Number(line!.units) }); expect(await check()).toEqual([]);
    // A missed class: on the invoice with a unit it needs a charge, without a unit it is listed with no amount, and one that is not on the invoice is not listed.
    await set(missed, { units: 1, invoice: true }); await set(unlisted, { units: 0, invoice: false }); expect(await check()).toEqual(['county_no_charge']);
    expect((await t.act(t.ctx, 'get_missing_charges', { from: '2026-11-01', to: '2026-11-30' })).classes).toMatchObject([{ event_id: missed, units: 1, attendance: 'Absent' }]); await set(missed, { units: 0 }); expect(await check()).toEqual([]);
    const { first } = await book(claim.id); expect(first.rows.map((r) => [r[0], r[1], r[3]])).toEqual([['11/03/2026', 'Attended', Number(line!.charge).toFixed(2)], ['11/10/2026', 'Absent', '0.00'], ['Total', '', Number(line!.charge).toFixed(2)]]);
    const { countyInvoiceNumbers } = await import('../../src/modules/billing/claim-county.js'); expect((await countyInvoiceNumbers(t.ctx.agency.id, [m.member.id])).size).toBe(0);
    await t.sql("update o_claim set form = 'invoice' where id = $1", [claim.id]); await t.claims.approveClaim(t.approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' }); await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'invoice', confirmation: 'ZZTEST' });
    const numbers = await countyInvoiceNumbers(t.ctx.agency.id, [m.member.id]); expect(numbers.get(`${m.member.id}:${missed}`)).toMatch(/^\d{10}$/); expect(numbers.has(`${m.member.id}:${unlisted}`)).toBe(false);
    // The county referral and the evidence report name that invoice.
    const number = numbers.get(`${m.member.id}:${missed}`); const { sessions } = await t.act(t.ctx, 'show_county_ledger', { id: referral.id }); const on = (id: string) => sessions.find((x: any) => x.event_id === id)?.invoice_number; expect([on(came), on(missed), on(unlisted)]).toEqual([number, number, null]);
    const { figureRows } = await import('../../src/modules/reports/required-figures.js'); const evidence = await figureRows(t.ctx, 'county_invoice', 'lines', { from: '2026-11-01', to: '2026-11-30', payerId: t.payer.id }); expect(evidence.filter((x) => x.path.includes(m.member.id)).map((x) => x.detail)).toEqual([`2026-11-03, invoice ${number}`, `2026-11-10, invoice ${number}`]);
    await t.act(t.ctx, 'set_county_invoice_format', { contract_id: t.contract.id, format: null }); await t.sql("update o_payer_contract set claim_form = '837p' where id = $1", [t.contract.id]); await t.useRoute(t.payer.id, 'direct_edi');
  });

  it('names an attachment in the claim and records that a person sent it', async () => {
    await t.useRoute(t.payer.id, 'direct_edi'); const m = await t.member(); const { line } = await t.signedNote(m.member.id); const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [line!.id] })).claims[0]!; const doc = await file(claim.id, 'zztest-record.txt');
    const { attachments } = await t.act(t.ctx, 'attach_to_claim', { claim_id: claim.id, document_id: doc, kind: 'M1', way: 'FX' }); const a = attachments[0];
    await t.claims.approveClaim(t.approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' }); const batch = await t.claims.createBatch(t.approver, { claimIds: [claim.id] }); expect(String(batch.file_content)).toContain(`PWK*M1*FX***AC*${String(a.control).toUpperCase()}~`);
    await expect(t.act(t.ctx, 'remove_claim_attachment', { attachment_id: a.id })).rejects.toThrow('references this attachment'); await expect(t.act(t.approver, 'record_attachment_sent', { attachment_id: a.id, on: day })).rejects.toThrow('Proof is required');
    expect((await t.act(t.approver, 'record_attachment_sent', { attachment_id: a.id, on: day, reference: 'ZZTEST fax 1' })).attachments[0]).toMatchObject({ sent_on: day, sent_by_name: 'Blake Biller' });
  });

  it('writes the file with the separators and taxonomy the payer’s guide asks for', async () => {
    await t.make('exchange_connection', { name: 'ZZTEST connection', payer_id: t.payer.id, route: 'manual', submitter_id: 'ZZTESTSENDER', receiver_id: '953865941', element_separator: 'pipe', component_separator: 'greater', segment_terminator: 'exclamation', taxonomy_on: 'billing' });
    const { claim } = await t.approvedClaim(); const text = String((await t.claims.createBatch(t.approver, { claimIds: [claim.id] })).file_content);
    expect(text.slice(0, 4)).toBe('ISA|'); expect(text.slice(104, 106)).toBe('>!'); expect(text).toContain('PRV|BI|PXC|251B00000X!'); expect(text).not.toContain('PRV|PE'); expect(text).not.toContain('*'); expect(text).not.toContain('~');
    expect((await import('../../src/modules/billing/edi837.js')).validate837P(text).errors).toEqual([]);
  });

  it('prints signature wording only when the payer takes software-printed claims and the agency approved it', async () => {
    const route = await t.useRoute(t.payer.id, 'paper'); const { claim } = await t.approvedClaim(); expect(await t.claims.printedSignature(t.ctx, claim)).toBeNull();
    await register.saveRoute(t.ctx, route.id, { printed_form: 'accepted', signature_wording: 'Signature on file' }); await register.approveRoute(t.approver, route.id); expect(await t.claims.printedSignature(t.ctx, claim)).toBe('Signature on file');
    const found = await t.engine.listRecords(t.ctx, 'claim', { filters: [{ field: 'staff_ids', op: 'contains', value: t.clinicianId }, { field: 'id', op: 'eq', value: claim.id }] } as never); expect(found.records).toHaveLength(1);
  });
});
