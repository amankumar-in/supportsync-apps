// Proves the Stedi route end to end with Stedi's sandbox (mock data only, never PHI): our own X12 5010 270 goes out
// through the app's Stedi transport, and Stedi's 271 comes back through the app's parser. Run with STEDI_API_KEY set
// to a test key: npx tsx --env-file=.env src/scripts/prove-stedi.ts
import { build270 } from '../modules/eligibility/build270.js';
import { parse271 } from '../modules/eligibility/parse271.js';
import { stediTransport } from '../modules/eligibility/transports.js';

// Stedi's published mock request: Aetna (60054), subscriber John Doe (member AETNA9wcSu), dependent Jordan Doe born 2001-07-14, NPI 1999999984.
const built = build270({
  sender: { id: 'SUPPORTSYNC' }, receiver: { id: 'STEDI' }, usage: 'T', controlNumber: 1, at: new Date(),
  payer: { name: 'AETNA', id: '60054' }, provider: { name: 'PROVIDER NAME', npi: '1999999984' },
  subscriber: { firstName: 'JOHN', lastName: 'DOE', memberId: 'AETNA9wcSu' } as never, dependent: { firstName: 'JORDAN', lastName: 'DOE', dateOfBirth: '2001-07-14' } as never,
  serviceDate: new Date().toISOString().slice(0, 10), serviceTypeCodes: ['30'], referenceId: 'SSPROVE1',
});
const response = await stediTransport().send({ x12: built.x12, attempt: 1, timeoutMs: 30000, payloadId: 'SSPROVE1', senderId: 'SUPPORTSYNC', receiverId: 'STEDI', at: new Date() });
const parsed = parse271(response.x12) as unknown as Record<string, unknown>;
const p = parsed as any; console.log(JSON.stringify({ httpStatus: response.httpStatus, starts271: response.x12.includes('ST*271'), rejections: p.rejections, structureIssues: p.structureIssues, payer: p.payer?.name, patient: p.patient ? Object.keys(p.patient) : null, benefits: (p.patient?.benefits ?? p.dependent?.benefits ?? []).length }, null, 1));
process.exit(0);
