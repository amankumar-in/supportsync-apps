// A stand-in payer for development, demos and tests. It reads a real 270 and writes a real 271
// (or 999), so everything downstream is exercised exactly as with a live payer. Every answer is
// fictional and says so in its message text. Nothing leaves the server.
import { parse270 } from './build270.js';
import { compactDate, writeEnvelopeEnd, writeEnvelopeStart, X12Writer } from './x12.js';
/** What staff can type to get each answer. Shown in the product wherever the simulator is in use. */
export const simulatorGuide = [
    { scenario: 'active', label: 'Active coverage', memberIdEnding: '5, 6, 7, 8 or 9', lastNameContains: 'ACTIVE' },
    { scenario: 'inactive', label: 'Coverage ended', memberIdEnding: '0', lastNameContains: 'INACTIVE' },
    { scenario: 'share_of_cost', label: 'Active with a share of cost', memberIdEnding: '1', lastNameContains: 'SHAREOFCOST' },
    { scenario: 'other_coverage', label: 'Active with other health coverage', memberIdEnding: '2', lastNameContains: 'OTHERCOVERAGE' },
    { scenario: 'medicare_dual', label: 'Active, also has Medicare', memberIdEnding: '3', lastNameContains: 'MEDICARE' },
    { scenario: 'not_found', label: 'Member not found', memberIdEnding: '4', lastNameContains: 'NOTFOUND' },
    { scenario: 'payer_down', label: 'Payer system unavailable', memberIdEnding: '95', lastNameContains: 'PAYERDOWN' },
    { scenario: 'retry_then_active', label: 'Unavailable on the first try, then active', memberIdEnding: '96', lastNameContains: 'RETRY' },
    { scenario: 'dob_mismatch', label: 'Date of birth does not match', memberIdEnding: '97', lastNameContains: 'DOBMISMATCH' },
    { scenario: 'timeout', label: 'No reply in time', memberIdEnding: '98', lastNameContains: 'TIMEOUT' },
    { scenario: 'bad_format', label: 'Request rejected as badly formed', memberIdEnding: '99', lastNameContains: 'BADFORMAT' },
];
export function pickScenario(question) {
    const who = question.dependent ?? question.subscriber;
    const name = `${who.lastName} ${who.firstName} ${question.subscriber.lastName}`.toUpperCase();
    // Longest names first so INACTIVE is not read as ACTIVE.
    for (const entry of [...simulatorGuide].sort((a, b) => b.lastNameContains.length - a.lastNameContains.length)) {
        if (name.includes(entry.lastNameContains))
            return entry.scenario;
    }
    const digits = question.subscriber.memberId.replace(/[^0-9]/g, '');
    const two = digits.slice(-2);
    if (two === '95')
        return 'payer_down';
    if (two === '96')
        return 'retry_then_active';
    if (two === '97')
        return 'dob_mismatch';
    if (two === '98')
        return 'timeout';
    if (two === '99')
        return 'bad_format';
    switch (digits.slice(-1)) {
        case '0': return 'inactive';
        case '1': return 'share_of_cost';
        case '2': return 'other_coverage';
        case '3': return 'medicare_dual';
        case '4': return 'not_found';
        default: return 'active';
    }
}
export class SimulatedTimeout extends Error {
}
const isMedicare = (q) => q.payer.id.toUpperCase() === 'CMS' || /MEDICARE/i.test(q.payer.name);
const NOTICE = 'SIMULATED ANSWER FOR TESTING. NOT A REAL ELIGIBILITY RESULT.';
/** Answers a 270. `attempt` starts at 1 and lets a scenario fail first and succeed on a retry. */
export function simulate271(request270, options = {}) {
    const q = parse270(request270);
    const at = options.at ?? new Date(Date.UTC(2026, 0, 1, 12, 0));
    const scenario = pickScenario(q);
    if (scenario === 'timeout')
        throw new SimulatedTimeout('The simulated payer did not reply.');
    const w = new X12Writer(q.delimiters);
    const control = Number(q.controlNumber) || 1;
    const stamp = at.toISOString();
    const date8 = stamp.slice(0, 10).replace(/-/g, '');
    const time4 = stamp.slice(11, 16).replace(':', '');
    const envelope = {
        senderId: q.receiverId, senderQualifier: q.receiverQualifier || 'ZZ', receiverId: q.senderId, receiverQualifier: q.senderQualifier || 'ZZ',
        controlNumber: control, usage: (q.usage === 'P' ? 'P' : 'T'), at,
    };
    if (scenario === 'bad_format') {
        writeEnvelopeStart(w, { ...envelope, functionalId: 'FA', version: '005010X231A1' });
        const start = w.count;
        w.add('ST', '999', '0001', '005010X231A1');
        w.add('AK1', 'HS', q.groupControlNumber || '1', '005010X279A1');
        w.add('AK2', '270', q.transactionControlNumber || '0001', '005010X279A1');
        w.add('IK3', 'NM1', '8', '2100C', '8');
        w.add('IK4', '9', '67', '7', q.subscriber.memberId);
        w.add('IK5', 'R', '5');
        w.add('AK9', 'R', '1', '1', '0');
        w.add('SE', String(w.count - start + 1), '0001');
        writeEnvelopeEnd(w, { controlNumber: control });
        return { x12: w.toString(), scenario };
    }
    writeEnvelopeStart(w, { ...envelope, functionalId: 'HB', version: '005010X279A1' });
    const start = w.count;
    w.add('ST', '271', '0001', '005010X279A1');
    w.add('BHT', '0022', '11', q.referenceId, date8, time4);
    const payerDown = scenario === 'payer_down' || (scenario === 'retry_then_active' && (options.attempt ?? 1) < 2);
    w.add('HL', '1', '', '20', payerDown ? '0' : '1');
    if (payerDown)
        w.add('AAA', 'Y', '', '42', 'R');
    w.add('NM1', 'PR', '2', q.payer.name, '', '', '', '', q.payer.idQualifier || 'PI', q.payer.id);
    if (!payerDown) {
        w.add('HL', '2', '1', '21', '1');
        w.add('NM1', '1P', q.provider.entityType || '2', q.provider.name, q.provider.firstName, '', '', '', 'XX', q.provider.npi);
        const hasDependent = Boolean(q.dependent);
        const trace = () => {
            if (q.trace)
                w.add('TRN', '2', q.trace.number, q.trace.originator);
            w.add('TRN', '1', `SIM${q.controlNumber}`, '9SIMULATOR');
        };
        w.add('HL', '3', '2', '22', hasDependent ? '1' : '0');
        if (!hasDependent)
            trace();
        w.add('NM1', 'IL', '1', q.subscriber.lastName, q.subscriber.firstName, q.subscriber.middleName, '', '', 'MI', q.subscriber.memberId);
        const patientDob = (q.dependent ?? q.subscriber).dateOfBirth;
        const serviceDate = q.serviceDate || stamp.slice(0, 10);
        const year = serviceDate.slice(0, 4);
        const monthStart = `${serviceDate.slice(0, 7)}-01`;
        const priorMonthEnd = new Date(new Date(`${monthStart}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
        const answer = () => {
            if (scenario === 'not_found') {
                w.add('AAA', 'N', '', hasDependent ? '67' : '75', 'C');
                return;
            }
            if (scenario === 'dob_mismatch') {
                w.add('AAA', 'N', '', '71', 'C');
                return;
            }
            w.add('N3', '100 ZZTEST STREET');
            w.add('N4', 'SANTA MARIA', 'CA', '93454', '', 'CY', '42');
            if (patientDob)
                w.add('DMG', 'D8', compactDate(patientDob), (q.dependent ?? q.subscriber).gender);
            if (hasDependent)
                w.add('INS', 'N', '19');
            if (isMedicare(q)) {
                if (scenario === 'inactive') {
                    w.add('EB', '6', 'IND', '30', 'MA');
                    w.add('DTP', '291', 'RD8', `${Number(year) - 3}0101-${compactDate(priorMonthEnd)}`);
                    w.add('MSG', NOTICE);
                    return;
                }
                w.add('EB', '1', 'IND', '30', 'MA');
                w.add('DTP', '291', 'D8', `${Number(year) - 3}0101`);
                w.add('MSG', NOTICE);
                w.add('EB', '1', 'IND', '30', 'MB');
                w.add('DTP', '291', 'D8', `${Number(year) - 3}0101`);
                w.add('EB', 'C', 'IND', '30', 'MB', '', '23', '100');
                w.add('DTP', '292', 'RD8', `${year}0101-${year}1231`);
                w.add('EB', 'C', 'IND', '30', 'MB', '', '29', '0');
                w.add('EB', 'A', 'IND', '30', 'MB', '', '27', '', '.2');
                if (scenario === 'other_coverage') {
                    w.add('EB', 'U', 'IND', '30', 'HN', 'ZZTEST ADVANTAGE PLAN');
                    w.add('REF', '18', 'H0000 001');
                    w.add('DTP', '290', 'D8', `${year}0101`);
                    w.add('LS', '2120');
                    w.add('NM1', 'PRP', '2', 'ZZTEST MEDICARE ADVANTAGE');
                    w.add('PER', 'IC', '', 'TE', '8055550142');
                    w.add('LE', '2120');
                }
                if (scenario === 'medicare_dual') {
                    w.add('EB', 'R', 'IND', '30', 'MC', 'MEDICAID');
                    w.add('MSG', 'QUALIFIED MEDICARE BENEFICIARY');
                }
                return;
            }
            if (scenario === 'inactive') {
                w.add('DTP', '356', 'D8', `${Number(year) - 1}0101`);
                w.add('DTP', '357', 'D8', compactDate(priorMonthEnd));
                w.add('EB', '6', 'IND', '30', 'HM', `${q.payer.name} MEDI-CAL`);
                w.add('MSG', `${NOTICE} COVERAGE ENDED.`);
                return;
            }
            const soc = scenario === 'share_of_cost';
            w.add('DTP', '356', 'D8', `${year}0101`);
            w.add('EB', '1', 'IND', '30', 'HM', `${q.payer.name} MEDI-CAL`);
            w.add('MSG', `${NOTICE} AID CODE ${soc ? '17' : 'M1'}. CNTY CODE 42. ${soc ? 'SOC 250.00' : 'NO SOC'}.`);
            const asked = q.serviceTypeCodes.filter((c) => c !== '30');
            w.add('EB', '1', 'IND', (asked.length ? asked : ['1', '33', '47', '48', '50', '86', '88', '98', 'AL', 'MH', 'UC']).join(q.delimiters.repetition), 'HM');
            w.add('EB', 'B', 'IND', '98', '', '', '27', '0');
            if (soc) {
                w.add('EB', 'Y', 'IND', '30', '', '', '34', '250');
                w.add('EB', 'Y', 'IND', '30', '', '', '29', '250');
                w.add('MSG', 'MEMBER MUST MEET SHARE OF COST BEFORE MEDI-CAL PAYS THIS MONTH.');
            }
            w.add('EB', 'MC', 'IND', '30', 'HM', `${q.payer.name} MEDI-CAL`);
            w.add('LS', '2120');
            w.add('NM1', 'Y2', '2', q.payer.name);
            w.add('PER', 'IC', 'MEMBER SERVICES', 'TE', '8055550100');
            w.add('LE', '2120');
            w.add('EB', 'L', 'IND', '30');
            w.add('LS', '2120');
            w.add('NM1', 'P3', '1', 'ZZTESTPCP', 'PAT', '', '', '', 'XX', '1234567893');
            w.add('PER', 'IC', '', 'TE', '8055550111');
            w.add('LE', '2120');
            if (scenario === 'other_coverage') {
                w.add('EB', 'R', 'IND', '30', 'C1', 'ZZTEST COMMERCIAL PPO');
                w.add('REF', 'IG', 'ZZTEST12345');
                w.add('DTP', '290', 'D8', `${year}0101`);
                w.add('LS', '2120');
                w.add('NM1', 'PRP', '2', 'ZZTEST COMMERCIAL HEALTH', '', '', '', '', 'PI', '99999');
                w.add('LE', '2120');
            }
            if (scenario === 'medicare_dual') {
                w.add('EB', 'R', 'IND', '30', 'MA');
                w.add('DTP', '290', 'D8', `${Number(year) - 2}0101`);
                w.add('EB', 'R', 'IND', '30', 'MB');
                w.add('DTP', '290', 'D8', `${Number(year) - 2}0101`);
            }
        };
        if (!hasDependent)
            answer();
        else {
            w.add('HL', '4', '3', '23', '0');
            trace();
            w.add('NM1', '03', '1', q.dependent.lastName, q.dependent.firstName);
            answer();
        }
    }
    w.add('SE', String(w.count - start + 1), '0001');
    writeEnvelopeEnd(w, { controlNumber: control });
    return { x12: w.toString(), scenario };
}
