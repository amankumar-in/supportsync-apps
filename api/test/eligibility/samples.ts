// Hand-written eligibility answers used by the tests. Every person, ID, phone number and plan here
// is fictional (names start ZZTEST, phone numbers use 555-01xx). None of this came from a payer.

const isa = (control: string, usage = 'T', sep = '*', comp = ':', rep = '^') =>
  ['ISA', '00', '          ', '00', '          ', 'ZZ', '953865941      ', 'ZZ', 'ZZTESTAGENCY   ', '261220', '0930', rep, '00501', control, '0', usage, comp].join(sep);

const wrap = (control: string, body: string[], group = 'HB', version = '005010X279A1') => {
  const lines = [isa(control), `GS*${group}*953865941*ZZTESTAGENCY*20261220*0930*${Number(control)}*X*${version}`, ...body, `GE*1*${Number(control)}`, `IEA*1*${control}`];
  return lines.map((l) => `${l}~`).join('');
};
const set271 = (segments: string[]) => ['ST*271*0001*005010X279A1', ...segments, `SE*${segments.length + 2}*0001`];

/** 1. Active Medi-Cal managed care member: plan, county, aid code in text, PCP, managed care plan, $0 copay. */
export const activeMediCalManagedCare = wrap('000000101', set271([
  'BHT*0022*11*ELG-000101*20261220*0930',
  'HL*1**20*1', 'NM1*PR*2*CENCAL HEALTH*****PI*95386', 'PER*IC*PROVIDER SERVICES*TE*8055550100',
  'HL*2*1*21*1', 'NM1*1P*2*ZZTEST COMMUNITY CARE*****XX*1234567893',
  'HL*3*2*22*0', 'TRN*2*ELG-000101*9123456789', 'TRN*1*PAYER778899*1953865941',
  'NM1*IL*1*ZZTESTRIVERA*ALEX*M***MI*90000005A', 'REF*1L*GRP42', 'N3*100 ZZTEST STREET', 'N4*SANTA MARIA*CA*93454**CY*42', 'DMG*D8*19800115*F',
  'DTP*356*D8*20260101',
  'EB*1*IND*30*HM*CENCAL HEALTH MEDI-CAL', 'MSG*AID CODE M1. CNTY CODE 42. NO SOC.',
  'EB*1*IND*1^33^47^48^50^86^88^98^AL^MH^UC*HM',
  'EB*B*IND*98***27*0',
  'EB*MC*IND*30*HM*CENCAL HEALTH MEDI-CAL', 'LS*2120', 'NM1*Y2*2*CENCAL HEALTH', 'PER*IC*MEMBER SERVICES*TE*8055550101', 'LE*2120',
  'EB*L*IND*30', 'LS*2120', 'NM1*P3*1*ZZTESTPCP*PAT****XX*1234567893', 'PER*IC**TE*8055550111', 'LE*2120',
]));

/** 2. Coverage ended at the end of last month. */
export const inactive = wrap('000000102', set271([
  'BHT*0022*11*ELG-000102*20261220*0930',
  'HL*1**20*1', 'NM1*PR*2*CENCAL HEALTH*****PI*95386',
  'HL*2*1*21*1', 'NM1*1P*2*ZZTEST COMMUNITY CARE*****XX*1234567893',
  'HL*3*2*22*0', 'TRN*2*ELG-000102*9123456789',
  'NM1*IL*1*ZZTESTNGUYEN*SAM****MI*90000010B', 'DMG*D8*19751103*M',
  'DTP*356*D8*20250101', 'DTP*357*D8*20261130',
  'EB*6*IND*30*HM*CENCAL HEALTH MEDI-CAL', 'MSG*COVERAGE ENDED',
]));

/** 3. Active with a monthly share of cost (spend-down) of $250, all of it still to be met. */
export const shareOfCost = wrap('000000103', set271([
  'BHT*0022*11*ELG-000103*20261220*0930',
  'HL*1**20*1', 'NM1*PR*2*MEDI-CAL*****PI*100065',
  'HL*2*1*21*1', 'NM1*1P*2*ZZTEST COMMUNITY CARE*****XX*1234567893',
  'HL*3*2*22*0', 'TRN*2*ELG-000103*9123456789',
  'NM1*IL*1*ZZTESTOKAFOR*JAMIE****MI*90000021C', 'DMG*D8*19500620*F',
  'DTP*307*RD8*20261201-20261231',
  'EB*1*IND*30*MC*MEDI-CAL', 'MSG*PRMY AID CODE 17. CNTY CODE 42. MEDI-CAL ELIGIBLE W/ SOC 250.00',
  'EB*Y*IND*30***34*250', 'EB*Y*IND*30***29*250', 'MSG*MEMBER MUST MEET SHARE OF COST BEFORE MEDI-CAL PAYS THIS MONTH',
]));

/** 4. Medicare, identified by MBI: Part A and Part B, Part B deductible and coinsurance, plus a Medicare Advantage plan. */
export const medicare = wrap('000000104', set271([
  'BHT*0022*11*ELG-000104*20261220*0930',
  'HL*1**20*1', 'NM1*PR*2*CMS*****PI*CMS',
  'HL*2*1*21*1', 'NM1*1P*2*ZZTEST COMMUNITY CARE*****XX*1234567893',
  'HL*3*2*22*0', 'TRN*2*ELG-000104*9123456789',
  'NM1*IL*1*ZZTESTHALE*MORGAN****MI*1EG4TE5MK73', 'N3*200 ZZTEST AVENUE', 'N4*SANTA MARIA*CA*93454', 'DMG*D8*19450704*M',
  'EB*1*IND*30*MA', 'DTP*291*D8*20100701',
  'EB*1*IND*30*MB', 'DTP*291*D8*20100701',
  'EB*C*IND*30*MB**23*100', 'DTP*292*RD8*20260101-20261231',
  'EB*C*IND*30*MB**29*40',
  'EB*A*IND*30*MB**27**.2',
  'EB*U*IND*30*HN*ZZTEST ADVANTAGE PLAN', 'REF*18*H0000 001', 'DTP*290*D8*20260101', 'LS*2120', 'NM1*PRP*2*ZZTEST MEDICARE ADVANTAGE', 'PER*IC**TE*8055550142', 'LE*2120',
]));

/** 5. The payer cannot find the member: AAA 75 in the subscriber loop, no benefit lines. */
export const subscriberNotFound = wrap('000000105', set271([
  'BHT*0022*11*ELG-000105*20261220*0930',
  'HL*1**20*1', 'NM1*PR*2*CENCAL HEALTH*****PI*95386',
  'HL*2*1*21*1', 'NM1*1P*2*ZZTEST COMMUNITY CARE*****XX*1234567893',
  'HL*3*2*22*0', 'TRN*2*ELG-000105*9123456789',
  'NM1*IL*1*ZZTESTUNKNOWN*PAT****MI*90000004D', 'AAA*N**75*C',
]));

/** 6. The payer's system is down: AAA 42 at the very top, nothing else. */
export const payerUnavailable = wrap('000000106', set271([
  'BHT*0022*11*ELG-000106*20261220*0930',
  'HL*1**20*0', 'AAA*Y**42*R', 'NM1*PR*2*CENCAL HEALTH*****PI*95386',
]));

/** 7. The patient is a child covered under a parent's policy: answer sits in the dependent loop. */
export const dependent = wrap('000000107', set271([
  'BHT*0022*11*ELG-000107*20261220*0930',
  'HL*1**20*1', 'NM1*PR*2*ZZTEST COMMERCIAL HEALTH*****PI*99999',
  'HL*2*1*21*1', 'NM1*1P*2*ZZTEST COMMUNITY CARE*****XX*1234567893',
  'HL*3*2*22*1', 'NM1*IL*1*ZZTESTPARK*DANA****MI*ZZW123456789', 'REF*6P*GROUP77',
  'HL*4*3*23*0', 'TRN*2*ELG-000107*9123456789',
  'NM1*03*1*ZZTESTPARK*RILEY', 'DMG*D8*20150309*F', 'INS*N*19', 'DTP*346*D8*20260101', 'DTP*347*D8*20261231',
  'EB*1*FAM*30*PR*ZZTEST PPO SILVER',
  'EB*B*IND*98***27*25****N*Y',
  'EB*C*FAM*30***23*3000', 'EB*C*FAM*30***29*1250.5',
  'EB*G*FAM*30***23*8000',
  'EB*A*IND*A8***27**.3*VS*20*Y*Y', 'HSD*VS*20***21*1',
]));

/** 8. Active, and the payer knows about other insurance that should be billed first, plus Medicare Part A. */
export const otherInsurance = wrap('000000108', set271([
  'BHT*0022*11*ELG-000108*20261220*0930',
  'HL*1**20*1', 'NM1*PR*2*CENCAL HEALTH*****PI*95386',
  'HL*2*1*21*1', 'NM1*1P*2*ZZTEST COMMUNITY CARE*****XX*1234567893',
  'HL*3*2*22*0', 'TRN*2*ELG-000108*9123456789',
  'NM1*IL*1*ZZTESTSANTOS*CASEY****MI*90000012E', 'DMG*D8*19600229*F',
  'DTP*356*D8*20260101',
  'EB*1*IND*30*HM*CENCAL HEALTH MEDI-CAL', 'MSG*AID CODE 60. CNTY CODE 40.',
  'EB*R*IND*30*C1*ZZTEST COMMERCIAL PPO', 'REF*IG*ZZTEST12345', 'REF*6P*GRP9', 'DTP*290*RD8*20260101-20261231', 'LS*2120', 'NM1*PRP*2*ZZTEST COMMERCIAL HEALTH*****PI*99999', 'LE*2120',
  'EB*R*IND*30*MA', 'DTP*290*D8*20240101',
]));

/** 9. The provider is not enrolled with the payer: AAA 51 in the provider loop. */
export const providerNotOnFile = wrap('000000109', set271([
  'BHT*0022*11*ELG-000109*20261220*0930',
  'HL*1**20*1', 'NM1*PR*2*CENCAL HEALTH*****PI*95386',
  'HL*2*1*21*0', 'NM1*1P*2*ZZTEST COMMUNITY CARE*****XX*1234567893', 'AAA*N**51*C',
]));

/** The same answer as sample 1 written with other separators (| for elements, > inside elements, a line break ending each segment, ! for repeats). */
export const activeWithOtherSeparators = (() => {
  const lines = activeMediCalManagedCare.split('~').filter(Boolean).map((line) => {
    if (line.startsWith('ISA')) return isa('000000101', 'T', '|', '>', '!');
    return line.replace(/\^/g, '!').replace(/\*/g, '|');
  });
  return lines.join('\r\n') + '\r\n';
})();

/** A 999 that rejects a 270: the member ID in NM109 has a character that is not allowed. */
export const rejected999 = wrap('000000110', [
  'ST*999*0001*005010X231A1', 'AK1*HS*17*005010X279A1', 'AK2*270*0001*005010X279A1', 'IK3*NM1*8*2100C*8', 'IK4*9*67*6*9000 0005A', 'IK5*R*5', 'AK9*R*1*1*0', 'SE*8*0001',
], 'FA', '005010X231A1');

/** A 999 that accepts the transaction. */
export const accepted999 = wrap('000000111', ['ST*999*0001*005010X231A1', 'AK1*HS*18*005010X279A1', 'AK2*270*0001*005010X279A1', 'IK5*A', 'AK9*A*1*1*1', 'SE*6*0001'], 'FA', '005010X231A1');

/** A TA1 rejecting the interchange because the receiver ID is unknown. */
export const rejectedTA1 = [isa('000000112'), 'TA1*000000017*261220*0930*R*009', 'IEA*0*000000112'].map((l) => `${l}~`).join('');
