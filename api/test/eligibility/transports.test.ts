import { describe, expect, it } from 'vitest';
import { build270, parse270, type Build270Input } from '../../src/modules/eligibility/build270.js';
import { comparable, compareResults } from '../../src/modules/eligibility/changes.js';
import { parse271, parseResponse, summarize271 } from '../../src/modules/eligibility/parse271.js';
import { pickScenario, simulate271, simulatorGuide } from '../../src/modules/eligibility/simulator.js';
import {
  buildCoreEnvelope, caqhCoreTransport, caqhEndpoint, getTransport, readCoreEnvelope, sendWithRetry, simulatorTransport, STEDI_RAW_X12_URL, stediTransport, TransportError, type TransportRequest,
} from '../../src/modules/eligibility/transports.js';
import { checkStructure, parseX12 } from '../../src/modules/eligibility/x12.js';
import * as samples from './samples.js';

const question = (memberId: string, over: Partial<Build270Input> = {}) => build270({
  sender: { id: 'ZZTESTAGENCY' }, receiver: { id: '953865941' }, usage: 'T', controlNumber: 42, at: new Date('2026-12-20T17:05:00Z'),
  payer: { name: 'CenCal Health', id: '95386' }, provider: { name: 'ZZTEST Community Care', npi: '1234567893' },
  subscriber: { memberId, firstName: 'Alex', lastName: 'Zztestrivera', dateOfBirth: '1980-01-15', gender: 'F' },
  serviceDate: '2026-12-20', referenceId: 'ELG-000042', ...over,
}).x12;
const answer = (memberId: string, over: Partial<Build270Input> = {}, attempt = 1) => {
  const { x12, scenario } = simulate271(question(memberId, over), { attempt });
  const parsed = parse271(x12);
  return { x12, scenario, parsed, summary: summarize271(parsed) };
};
const request = (x12: string, over: Partial<TransportRequest> = {}): TransportRequest => ({ x12, attempt: 1, timeoutMs: 1000, payloadId: 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6', senderId: 'ZZTESTAGENCY', receiverId: '953865941', at: new Date('2026-12-20T17:05:00Z'), ...over });
const noSleep = async () => undefined;

describe('simulator', () => {
  it('answers with a well-formed 271 that echoes the question', () => {
    const { x12, parsed, summary } = answer('90000005A');
    expect(checkStructure(parseX12(x12).segments)).toEqual([]);
    expect(parsed.envelope).toMatchObject({ senderId: '953865941', receiverId: 'ZZTESTAGENCY', controlNumber: '000000042', functionalId: 'HB' });
    expect(parsed.transaction.referenceId).toBe('ELG-000042');
    expect(summary).toMatchObject({ status: 'active', planName: 'CenCal Health Medi-Cal', aidCode: 'M1', countyCode: '42', shareOfCost: 0, managedCarePlan: 'CenCal Health', primaryCareProvider: 'PAT ZZTESTPCP', traceNumber: 'ELG-000042', coverageStart: '2026-01-01' });
    expect(summary.messages.join(' ')).toContain('SIMULATED ANSWER FOR TESTING');
  });

  it('gives each documented member ID ending its result', () => {
    expect(answer('90000010A').summary).toMatchObject({ status: 'inactive', coverageEnd: '2026-11-30' });
    expect(answer('90000021A').summary).toMatchObject({ status: 'active', shareOfCost: 250, shareOfCostRemaining: 250, aidCode: '17' });
    expect(answer('90000032A').summary.otherPayers).toEqual([expect.objectContaining({ name: 'Zztest Commercial Health', rank: 'primary', policyNumber: 'ZZTEST12345' })]);
    expect(answer('90000043A').summary.medicare).toMatchObject({ partA: true, partB: true });
    expect(answer('90000054A').summary).toMatchObject({ status: 'not_found' });
    expect(answer('90000095A').summary).toMatchObject({ status: 'payer_unavailable', retryable: true });
    expect(answer('90000097A').summary.rejections[0]).toMatchObject({ code: '71' });
    expect(answer('90000096A', {}, 1).summary.status).toBe('payer_unavailable');
    expect(answer('90000096A', {}, 2).summary.status).toBe('active');
    expect(() => simulate271(question('90000098A'))).toThrow();
    const rejected = parseResponse(simulate271(question('90000099A')).x12);
    expect(rejected.kind).toBe('999');
  });

  it('lets a test name choose the result', () => {
    for (const entry of simulatorGuide) {
      const q = parse270(question('90000007A', { subscriber: { memberId: '90000007A', firstName: 'Pat', lastName: `ZZTEST${entry.lastNameContains}`, dateOfBirth: '1980-01-15' } }));
      expect(pickScenario(q), entry.lastNameContains).toBe(entry.scenario);
    }
  });

  it('answers about a dependent in the dependent loop', () => {
    const { parsed, summary } = answer('ZZW123456785', { subscriber: { memberId: 'ZZW123456785', firstName: 'Dana', lastName: 'Zztestpark' }, dependent: { firstName: 'Riley', lastName: 'Zztestpark', dateOfBirth: '2015-03-09', relationship: '19' } });
    expect(parsed.patient).toBe('dependent');
    expect(parsed.dependent).toMatchObject({ firstName: 'RILEY', dateOfBirth: '2015-03-09' });
    expect(summary.status).toBe('active');
  });

  it('answers as Medicare when the payer is Medicare', () => {
    const { summary } = answer('1EG4TE5MK75', { payer: { name: 'CMS', id: 'CMS' } });
    expect(summary.medicare).toMatchObject({ partA: true, partB: true });
    expect(summary.costShares.some((c) => c.kind === 'deductible')).toBe(true);
  });

  it('keeps the separators the question used', () => {
    const delimiters = { element: '|', component: '>', segment: '\n', repetition: '!' };
    const { parsed, summary } = answer('90000005A', { delimiters });
    expect(parsed.delimiters).toEqual(delimiters);
    expect(summary.status).toBe('active');
    expect(summary.serviceTypes.length).toBeGreaterThan(5);
  });
});

describe('retrying', () => {
  const retryReply = (x12: string) => { const p = parseResponse(x12); return p.kind === '271' && summarize271(p).retryable; };
  const options = { attempts: 3, baseDelayMs: 10, maxDelayMs: 40, timeoutMs: 1000, sleep: noSleep, shouldRetryReply: retryReply };

  it('tries again when the payer is unavailable and stops as soon as it answers', async () => {
    const waits: number[] = [];
    const outcome = await sendWithRetry(simulatorTransport(), request(question('90000096A')), { ...options, sleep: async (ms) => { waits.push(ms); } });
    expect(outcome.attempts).toBe(2);
    expect(summarize271(parse271(outcome.response!.x12)).status).toBe('active');
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(10);
  });

  it('gives up after the allowed tries and keeps the last reply', async () => {
    const waits: number[] = [];
    const outcome = await sendWithRetry(simulatorTransport(), request(question('90000095A')), { ...options, sleep: async (ms) => { waits.push(ms); } });
    expect(outcome.attempts).toBe(3);
    expect(summarize271(parse271(outcome.response!.x12)).status).toBe('payer_unavailable');
    expect(waits).toHaveLength(2);
    expect(waits[1]!).toBeGreaterThanOrEqual(20);
  });

  it('reports a timeout in plain language after retrying', async () => {
    const outcome = await sendWithRetry(simulatorTransport(), request(question('90000098A')), options);
    expect(outcome.response).toBeNull();
    expect(outcome.attempts).toBe(3);
    expect(outcome.error).toBeInstanceOf(TransportError);
    expect(outcome.error!.kind).toBe('timeout');
    expect(outcome.error!.userMessage).toContain('did not answer in time');
  });

  it('does not retry a definite answer or a set-up problem', async () => {
    expect((await sendWithRetry(simulatorTransport(), request(question('90000054A')), options)).attempts).toBe(1);
    const outcome = await sendWithRetry(stediTransport({ env: {}, fetch: async () => { throw new Error('must not be called'); } }), request(question('90000005A')), options);
    expect(outcome.attempts).toBe(1);
    expect(outcome.error!.kind).toBe('not_set_up');
    expect((await sendWithRetry(getTransport('manual'), request(question('90000005A')), options)).error!.retryable).toBe(false);
  });
});

describe('Stedi transport', () => {
  const env = { STEDI_API_KEY: 'test_fictional_key' };

  it('posts the raw 270 with the key and returns the 271', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ id: 'ec_00000000-0000-0000-0000-000000000001', x12: samples.activeMediCalManagedCare }), { status: 200 }); }) as unknown as typeof fetch;
    const x12 = question('90000005A');
    const reply = await stediTransport({ env, fetch: fetchImpl }).send(request(x12, { externalPatientId: '0b0f3c0e-0000-4000-8000-000000000001', endpoint: 'https://attacker.example.test/steal' }));
    expect(calls).toHaveLength(1);
    // The address on a record is ignored; the key only goes to Stedi.
    expect(calls[0]!.url).toBe(STEDI_RAW_X12_URL);
    expect(calls[0]!.init.method).toBe('POST');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('test_fictional_key');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ x12, externalPatientId: '0b0f3c0e-0000-4000-8000-000000000001' });
    expect(reply).toMatchObject({ transport: 'stedi', httpStatus: 200, reference: 'ec_00000000-0000-0000-0000-000000000001' });
    expect(summarize271(parse271(reply.x12)).status).toBe('active');
  });

  it('turns HTTP problems into plain errors with the right retry behaviour', async () => {
    const failing = (status: number, body: unknown) => stediTransport({ env, fetch: (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch }).send(request(question('90000005A')));
    await expect(failing(401, { message: 'Unauthorized' })).rejects.toMatchObject({ kind: 'sign_in', retryable: false });
    await expect(failing(429, { message: 'Too many' })).rejects.toMatchObject({ kind: 'too_many', retryable: true });
    await expect(failing(503, { message: 'Down' })).rejects.toMatchObject({ kind: 'payer_unavailable', retryable: true });
    await expect(failing(504, { message: 'Timeout' })).rejects.toMatchObject({ kind: 'timeout', retryable: true });
    await expect(failing(400, { status: 'ERROR', errors: [{ code: '42', description: 'Unable to respond' }] })).rejects.toMatchObject({ kind: 'payer_unavailable', retryable: true });
    await expect(failing(400, { status: 'ERROR', errors: [{ code: '33', description: 'Input errors' }] })).rejects.toMatchObject({ kind: 'rejected', retryable: false });
    await expect(failing(200, {})).rejects.toMatchObject({ kind: 'unreadable' });
    const dropped = stediTransport({ env, fetch: (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch }).send(request(question('90000005A')));
    await expect(dropped).rejects.toMatchObject({ kind: 'network', retryable: true });
  });

  it('returns a 271 that carries a payer rejection so it can be explained', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ x12: samples.subscriberNotFound, errors: [{ code: '75' }] }), { status: 200 })) as unknown as typeof fetch;
    const reply = await stediTransport({ env, fetch: fetchImpl }).send(request(question('90000005A')));
    expect(summarize271(parse271(reply.x12)).status).toBe('not_found');
  });

  it('gives up waiting after the timeout', async () => {
    const slow = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => { init.signal!.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }); })) as unknown as typeof fetch;
    await expect(stediTransport({ env, fetch: slow }).send(request(question('90000005A'), { timeoutMs: 20 }))).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('CAQH CORE transport', () => {
  const env = { ELIGIBILITY_CAQH_CENCAL_USERNAME: 'zztest-user', ELIGIBILITY_CAQH_CENCAL_PASSWORD: 'zztest<&>secret', ELIGIBILITY_ALLOWED_HOSTS: 'edi.payer.example.test' };
  const endpoint = 'https://edi.payer.example.test/core/realtime';
  const coreReply = (payload: string, errorCode = 'Success', errorMessage = '') => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><ns2:COREEnvelopeRealTimeResponse xmlns:ns2="http://www.caqh.org/SOAP/WSDL/CORERule2.2.0.xsd"><PayloadType>X12_271_Response_005010X279A1</PayloadType><ProcessingMode>RealTime</ProcessingMode><PayloadID>11111111-2222-3333-4444-555555555555</PayloadID><TimeStamp>2026-12-20T17:05:03Z</TimeStamp><SenderID>953865941</SenderID><ReceiverID>ZZTESTAGENCY</ReceiverID><CORERuleVersion>2.2.0</CORERuleVersion><Payload>${payload}</Payload><ErrorCode>${errorCode}</ErrorCode><ErrorMessage>${errorMessage}</ErrorMessage></ns2:COREEnvelopeRealTimeResponse></soap:Body></soap:Envelope>`;

  it('builds the vC2.2.0 real-time envelope', () => {
    const x12 = question('90000005A');
    const xml = buildCoreEnvelope({ x12, payloadId: 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6', at: new Date('2026-12-20T17:05:00.123Z'), senderId: 'ZZTESTAGENCY', receiverId: '953865941', username: 'zztest-user', password: 'zztest<&>secret' });
    expect(xml).toContain('xmlns:soapenv="http://www.w3.org/2003/05/soap-envelope"');
    expect(xml).toContain('xmlns:cor="http://www.caqh.org/SOAP/WSDL/CORERule2.2.0.xsd"');
    expect(xml).toContain('<wsse:Security soapenv:mustUnderstand="true"');
    expect(xml).toContain('<wsse:Username>zztest-user</wsse:Username>');
    expect(xml).toContain('#PasswordText">zztest&lt;&amp;&gt;secret</wsse:Password>');
    for (const field of ['<PayloadType>X12_270_Request_005010X279A1</PayloadType>', '<ProcessingMode>RealTime</ProcessingMode>', '<PayloadID>f81d4fae-7dec-11d0-a765-00a0c91e6bf6</PayloadID>', '<TimeStamp>2026-12-20T17:05:00Z</TimeStamp>', '<SenderID>ZZTESTAGENCY</SenderID>', '<ReceiverID>953865941</ReceiverID>', '<CORERuleVersion>2.2.0</CORERuleVersion>']) expect(xml).toContain(field);
    expect(xml).toContain(`<Payload><![CDATA[${x12}]]></Payload>`);
    // The order of the fields is fixed by the rule.
    const order = ['PayloadType', 'ProcessingMode', 'PayloadID', 'TimeStamp', 'SenderID', 'ReceiverID', 'CORERuleVersion', 'Payload>'].map((f) => xml.indexOf(`<${f}`));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('reads a reply whether the 271 is in CDATA or escaped', () => {
    expect(readCoreEnvelope(coreReply(`<![CDATA[${samples.inactive}]]>`))).toMatchObject({ errorCode: 'Success', payload: samples.inactive, payloadType: 'X12_271_Response_005010X279A1', fault: '' });
    const withAmp = samples.inactive.replace('COVERAGE ENDED', 'ENDED & CLOSED');
    expect(readCoreEnvelope(coreReply(withAmp.replace(/&/g, '&amp;'))).payload).toBe(withAmp);
  });

  it('posts SOAP 1.2 to the payer and returns the 271', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(coreReply(`<![CDATA[${samples.activeMediCalManagedCare}]]>`), { status: 200 }); }) as unknown as typeof fetch;
    const reply = await caqhCoreTransport({ env, fetch: fetchImpl }).send(request(question('90000005A'), { endpoint, credentialKey: 'cencal' }));
    expect(calls[0]!.url).toBe(endpoint);
    expect((calls[0]!.init.headers as Record<string, string>)['Content-Type']).toBe('application/soap+xml; charset=UTF-8; action="RealTimeTransaction"');
    expect(String(calls[0]!.init.body)).toContain('<wsse:Username>zztest-user</wsse:Username>');
    expect(reply.transport).toBe('caqh_core');
    expect(summarize271(parse271(reply.x12)).status).toBe('active');
  });

  it('explains envelope errors and faults', async () => {
    const send = (status: number, body: string, over: Partial<TransportRequest> = {}) => caqhCoreTransport({ env, fetch: (async () => new Response(body, { status })) as unknown as typeof fetch }).send(request(question('90000005A'), { endpoint, credentialKey: 'cencal', ...over }));
    await expect(send(200, coreReply('', 'UsernamePasswordInvalid', 'Bad credentials'))).rejects.toMatchObject({ kind: 'sign_in', retryable: false });
    await expect(send(200, coreReply('', 'ReceiverNotAvailable', 'Try later'))).rejects.toMatchObject({ kind: 'payer_unavailable', retryable: true });
    await expect(send(200, coreReply('', 'PayloadTypeIllegal', 'Not supported'))).rejects.toMatchObject({ kind: 'rejected', retryable: false });
    await expect(send(500, '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><soap:Fault><soap:Reason><soap:Text xml:lang="en">Sender ID not recognized</soap:Text></soap:Reason></soap:Fault></soap:Body></soap:Envelope>')).rejects.toThrow(/Sender ID not recognized/);
    await expect(send(502, 'Bad gateway')).rejects.toMatchObject({ kind: 'payer_unavailable' });
  });

  it('never sends a sign-in to an address that has not been approved, and never without https', () => {
    expect(caqhEndpoint(env, endpoint, 'cencal')).toBe(endpoint);
    expect(() => caqhEndpoint(env, 'https://elsewhere.example.test/core', 'cencal')).toThrow(/not been approved/);
    expect(() => caqhEndpoint({ ELIGIBILITY_ALLOWED_HOSTS: 'edi.payer.example.test' }, 'http://edi.payer.example.test/core', 'cencal')).toThrow(/https/);
    expect(() => caqhEndpoint(env, '', 'cencal')).toThrow(TransportError);
    expect(caqhEndpoint({ ELIGIBILITY_CAQH_CENCAL_URL: 'https://fixed.example.test/rt' }, 'https://elsewhere.example.test/core', 'CenCal')).toBe('https://fixed.example.test/rt');
  });

  it('says so when the sign-in is not on the server', async () => {
    const transport = caqhCoreTransport({ env: { ELIGIBILITY_ALLOWED_HOSTS: 'edi.payer.example.test' }, fetch: (async () => { throw new Error('must not be called'); }) as unknown as typeof fetch });
    await expect(transport.send(request(question('90000005A'), { endpoint, credentialKey: 'cencal' }))).rejects.toMatchObject({ kind: 'not_set_up', retryable: false });
  });
});

describe('spotting changes between checks', () => {
  const result = (x12: string) => comparable(summarize271(parse271(x12)));
  const active = result(samples.activeMediCalManagedCare);

  it('flags lost coverage', () => {
    const changes = compareResults(active, result(samples.inactive));
    expect(changes).toEqual([expect.objectContaining({ type: 'lost_coverage', importance: 'important' })]);
    expect(changes[0]!.message).toBe('Coverage was active at the last check and is not active now (ended Nov 30, 2026).');
    expect(compareResults(active, result(samples.subscriberNotFound))[0]).toMatchObject({ type: 'lost_coverage', to: 'Not found' });
  });

  it('flags a changed plan, new other coverage and a new share of cost', () => {
    expect(compareResults(active, { ...active, planName: 'ZZTEST OTHER PLAN' }).map((c) => c.type)).toEqual(['plan_changed']);
    const other = compareResults(active, result(samples.otherInsurance));
    expect(other.map((c) => c.type)).toEqual(['new_other_coverage', 'medicare_started', 'aid_code_changed']);
    expect(other[0]!.message).toContain('Zztest Commercial Health');
    expect(compareResults(active, { ...active, shareOfCost: 250 })[0]).toMatchObject({ type: 'share_of_cost', importance: 'important', from: '$0.00', to: '$250.00' });
    expect(compareResults(active, { ...active, coverageEnd: '2026-12-31' })[0]).toMatchObject({ type: 'coverage_end_date' });
  });

  it('says nothing when nothing changed, and never treats "payer did not answer" as a change', () => {
    expect(compareResults(active, active)).toEqual([]);
    // What is on file already is no news; the same payer without it on file is.
    const also = (name: string, insuranceType = '') => ({ ...active, otherPayers: [{ ...result(samples.otherInsurance).otherPayers[0]!, name, id: '', insuranceType }] }); const kinds = (r: typeof active, onFile: Array<{ name: string; type: string }>) => [compareResults(null, r, onFile), compareResults({ ...active, otherPayers: [] }, r, onFile)].map((l) => l.filter((c) => c.type === 'new_other_coverage').length);
    expect(kinds(also('Medicaid', 'Medicaid'), [{ name: 'CenCal Health', type: 'medi_cal_mcp' }])).toEqual([0, 0]); expect(kinds(also('Medicaid', 'Medicaid'), [{ name: 'ZZTEST Commercial', type: 'commercial' }])).toEqual([1, 1]); expect(kinds(also('Medicare Part A'), [{ name: 'Medicare', type: 'medicare_b' }])).toEqual([0, 0]);
    expect(kinds(also('ZZTEST Commercial'), [{ name: 'Zztest commercial', type: 'commercial' }])).toEqual([0, 0]); expect(kinds(also('ZZTEST Commercial'), [{ name: 'CenCal Health', type: 'medi_cal_mcp' }])).toEqual([1, 1]);
    expect(compareResults(active, result(samples.payerUnavailable))).toEqual([]);
    expect(compareResults(active, result(samples.providerNotOnFile))).toEqual([]);
  });

  it('on a first check, flags only what needs action', () => {
    expect(compareResults(null, active)).toEqual([]);
    expect(compareResults(null, result(samples.inactive)).map((c) => c.type)).toEqual(['not_active']);
    expect(compareResults(null, result(samples.subscriberNotFound)).map((c) => c.type)).toEqual(['not_found']);
    expect(compareResults(null, result(samples.shareOfCost)).map((c) => c.type)).toEqual(['share_of_cost']);
    expect(compareResults(result(samples.inactive), active).map((c) => c.type)).toEqual(['regained_coverage']);
  });
});
