// Fictional people, providers, numbers and amounts for billing tests. Nothing here is real.
import type { ClaimDoc, InterchangeOptions } from '../../src/modules/billing/edi837.js';

export const claimDoc = (over: Partial<ClaimDoc> = {}): ClaimDoc => ({
  claimNumber: 'CLM-000001', frequency: '1', originalPayerClaimNumber: null,
  billingProvider: { name: 'ZZTEST Community Care Services', npi: '1234567893', taxId: '123456789', taxonomy: '251B00000X', street: '100 Test Street', unit: null, city: 'Santa Maria', state: 'CA', zip: '934541234', phone: '8055550100', contactName: 'Blake Biller', payTo: null },
  subscriber: { memberId: '91234567A', lastName: 'ZZTEST Rivera', firstName: 'Alma', middleName: null, dob: '1961-03-14', sex: 'F', street: '200 Sample Ave', unit: 'Apt 2', city: 'Santa Maria', state: 'CA', zip: '93454', groupNumber: null },
  payer: { name: 'ZZTEST Health Plan', payerId: '95386', filingIndicator: 'MC', responsibility: 'P' },
  placeOfService: '12', diagnoses: ['Z59.00', 'Z71.89'], authorizationNumber: 'W1234567', totalCharge: 250, serviceFrom: '2026-11-03', serviceTo: '2026-11-10',
  lines: [
    { lineNumber: 1, controlNumber: 'CHG-000001', serviceDate: '2026-11-03', code: 'G9008', modifiers: ['U1'], charge: 150, units: 3, pointers: [1, 2], authorizationNumber: 'W1234567', rendering: { lastName: 'Clinician', firstName: 'Riley', npi: '1245319599', taxonomy: '101YM0800X' } },
    { lineNumber: 2, controlNumber: 'CHG-000002', serviceDate: '2026-11-10', code: 'G9012', modifiers: ['U2', 'GQ'], charge: 100, units: 2, placeOfService: '02', pointers: [1], authorizationNumber: 'W1234567', rendering: null },
  ],
  ...over,
});

export const envelope = (over: Partial<InterchangeOptions> = {}): InterchangeOptions => ({
  senderId: 'ZZTESTSENDER', receiverId: '953865941', submitterName: 'ZZTEST Community Care Services', submitterId: 'ZZTESTSENDER', contactName: 'Blake Biller', contactPhone: '(805) 555-0100', contactEmail: null,
  receiverName: 'ZZTEST Health Plan', interchangeControl: 17, groupControl: 17, firstSetControl: 1, usage: 'T', date: '2026-12-01', time: '0930', batchReference: 'BAT-000001', ...over,
});

const isa = (kind: string, version: string) => [
  'ISA*00*          *00*          *ZZ*953865941      *ZZ*ZZTESTSENDER   *261218*0900*^*00501*000000101*0*T*:~',
  `GS*${kind}*953865941*ZZTESTSENDER*20261218*0900*101*X*${version}~`,
];
const tail = ['GE*1*101~', 'IEA*1*000000101~'];

/**
 * One payment of $50.00: claim 1 paid in full, claim 2 paid $60 of $100 (CO-45), claim 3 denied on
 * three lines (CO-197, CO-16 with a remark code, PR-1), claim 4 a reversal of an earlier $100 payment,
 * then provider-level adjustments: $25 withheld for an overpayment (WO) and $15 interest paid (L6).
 * 100 + 60 + 0 - 100 = 60 paid on claims; 60 - (25 - 15) = 50 paid.
 */
/** Writes into each SE the number of lines its transaction really has. */
export const counted = (text: string) => { let n = 0; return text.split('~').map((raw) => { const s = raw.trimStart(); const lead = raw.slice(0, raw.length - s.length); if (s.startsWith('ST*')) n = 0; n += 1; return s.startsWith('SE*') ? `${lead}SE*${n}*${s.split('*')[2]}` : raw; }).join('~'); };

export const remit835 = (numbers: { claims?: string[]; lines?: string[]; payment?: string; trace?: string } = {}) => {
  const c = numbers.claims ?? ['CLM-000001', 'CLM-000002', 'CLM-000003', 'CLM-000004'];
  const l = numbers.lines ?? ['CHG-000001', 'CHG-000002', 'CHG-000003', 'CHG-000004', 'CHG-000005', 'CHG-000006'];
  return counted([
    ...isa('HP', '005010X221A1'),
    'ST*835*0001~',
    `BPR*I*${numbers.payment ?? '50'}*C*ACH*CCP*01*999999992*DA*123456*1953865941**01*999988880*DA*98765*20261218~`,
    `TRN*1*${numbers.trace ?? 'EFT20261218001'}*1953865941~`,
    'REF*EV*ZZTESTSENDER~', 'DTM*405*20261217~',
    'N1*PR*ZZTEST HEALTH PLAN~', 'N3*PO BOX 1~', 'N4*SANTA BARBARA*CA*93110~', 'REF*2U*95386~',
    'N1*PE*ZZTEST COMMUNITY CARE SERVICES*XX*1234567893~', 'REF*TJ*123456789~',
    'LX*1~',
    `CLP*${c[0]}*1*100*100*0*MC*PCN0001*11*1~`, 'NM1*QC*1*ZZTEST RIVERA*ALMA****MI*91234567A~', 'DTM*232*20261101~',
    'SVC*HC:G9008:U1*100*100**4~', 'DTM*472*20261101~', `REF*6R*${l[0]}~`, 'AMT*B6*100~',
    `CLP*${c[1]}*1*100*60*0*MC*PCN0002*11*1~`, 'NM1*QC*1*ZZTEST OKAFOR*BEN****MI*92345678B~',
    'SVC*HC:G9012:U2*100*60**4~', 'DTM*472*20261102~', 'CAS*CO*45*40~', `REF*6R*${l[1]}~`, 'AMT*B6*60~',
    `CLP*${c[2]}*4*300*0*100*MC*PCN0003*11*1~`, 'NM1*QC*1*ZZTEST LOPEZ*CARMEN****MI*93456789C~',
    'SVC*HC:G9008:U1*100*0**4~', 'DTM*472*20261103~', 'CAS*CO*197*100~', `REF*6R*${l[2]}~`,
    'SVC*HC:G9008:U1:GQ*100*0**4~', 'DTM*472*20261104~', 'CAS*CO*16*100~', `REF*6R*${l[3]}~`, 'LQ*HE*MA130~',
    'SVC*HC:G9012:U2*100*0**4~', 'DTM*472*20261105~', 'CAS*PR*1*100~', `REF*6R*${l[4]}~`,
    `CLP*${c[3]}*22*-100*-100**MC*PCN0000*11*1~`, 'NM1*QC*1*ZZTEST NGUYEN*DAO****MI*94567890D~',
    'SVC*HC:G9008:U1*-100*-100**-4~', 'DTM*472*20261001~', `REF*6R*${l[5]}~`,
    'PLB*1234567893*20261231*WO:PCN0099*25*L6:INT001*-15~',
    'SE*0*0001~', ...tail,
  ].join('\n'));
};

/** Two claims in group 17: the first accepted, the second rejected because the member ID (NM109) is missing. */
export const ack999 = (group = '17', sets: [string, string] = ['0001', '0002']) => counted([
  ...isa('FA', '005010X231A1'),
  'ST*999*0001*005010X231A1~',
  `AK1*HC*${group}*005010X222A1~`,
  `AK2*837*${sets[0]}*005010X222A1~`, 'IK5*A~',
  `AK2*837*${sets[1]}*005010X222A1~`, 'IK3*NM1*15*2010BA*8~', 'IK4*9*67*1~', 'IK5*R*5~',
  'AK9*P*2*2*1~',
  'SE*0*0001~', ...tail,
].join('\n'));

/** Claim 1 accepted with the payer's claim number; claim 2 rejected for the subscriber's ID, with a line-level status. */
export const ack277 = (claims: [string, string] = ['CLM-000001', 'CLM-000002']) => counted([
  ...isa('HN', '005010X214'),
  'ST*277*0001*005010X214~', 'BHT*0085*08*277X2140001*20261219*1200*TH~',
  'HL*1**20*1~', 'NM1*PR*2*ZZTEST HEALTH PLAN*****PI*95386~', 'TRN*1*PAYERTRACE1~', 'DTP*050*D8*20261219~', 'DTP*009*D8*20261219~',
  'HL*2*1*21*1~', 'NM1*41*2*ZZTEST COMMUNITY CARE SERVICES*****46*ZZTESTSENDER~', 'TRN*2*BAT-000001~', 'STC*A1:19:PR*20261219*WQ*200~', 'QTY*90*1~', 'QTY*AA*1~', 'AMT*YU*100~', 'AMT*YY*100~',
  'HL*3*2*19*1~', 'NM1*85*2*ZZTEST COMMUNITY CARE SERVICES*****XX*1234567893~', 'TRN*1*0~',
  'HL*4*3*PT~', 'NM1*QC*1*ZZTEST RIVERA*ALMA****MI*91234567A~', `TRN*2*${claims[0]}~`, 'STC*A2:20:PR*20261219*WQ*100~', 'REF*1K*PCN0001~', 'REF*D9*CH0001~', 'DTP*472*D8*20261101~',
  'HL*5*3*PT~', 'NM1*QC*1*ZZTEST OKAFOR*BEN****MI*92345678B~', `TRN*2*${claims[1]}~`, 'STC*A7:164:IL*20261219*U*100~', 'DTP*472*D8*20261102~',
  'SVC*HC:G9012:U2*100*****1~', 'STC*A7:507*20261219*U~', 'REF*FJ*CHG-000002~',
  'SE*0*0001~', ...tail,
].join('\n'));
