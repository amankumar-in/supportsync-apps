// A made-up export shaped like the ones agencies bring: people with active and ended cases, signed notes as PDFs, an amendment, a
// protected attachment, visits, claims, a denial and a balance, two people with one name, and a later export with a late change.
// Every person is fictional. It is used to rehearse a migration before real data is loaded (research MIG-T1 to MIG-T4).
import PDFDocument from 'pdfkit';
import { buildZip } from '../documents/zip.js';
const q = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (head, rows) => Buffer.from([head, ...rows].map((r) => r.map(q).join(',')).join('\r\n'), 'utf8');
export async function notePdf(title, lines) { const d = new PDFDocument({ size: 'LETTER', info: { Title: title, CreationDate: new Date(0), ModDate: new Date(0) } }); const parts = []; d.on('data', (x) => parts.push(x)); const end = new Promise((r) => d.on('end', () => r(Buffer.concat(parts)))); d.fontSize(14).text(title).moveDown().fontSize(11); for (const l of lines)
    d.text(l); d.end(); return end; }
const PEOPLE = [['C-1001', 'ZZTEST Maria', 'Lopez', '03/14/1985', '91234501A', 'Active', 'Span.', '(805) 555-0111', 'Y'], ['C-1002', 'ZZTEST John', 'Avila', '06/21/1980', '', 'Active', 'English', '(805) 555-0112', ''], ['C-1003', 'ZZTEST John', 'Avila', '06/21/1980', '', 'Active', 'English', '(805) 555-0113', 'N'], ['C-1004', 'ZZTEST Dee', 'Moss', '12/02/1971', '91234504D', 'Inactive - moved', 'English', '', ''], ['C-1005', 'ZZTEST Omar', 'Haddad', '01/30/1964', '91234505E', 'Active', 'Arabic', '(805) 555-0115', 'Y']];
/** `later` is the second export, two days before the change of system: one change, one new visit, one visit left out. */
export async function practiceExport(later = false, own = {}) {
    const payer = own.payer ?? 'ZZTEST Plan';
    const staff = own.staff ?? 'Rios, Ana';
    const signed = `Electronically signed by ${staff.includes(',') ? staff.split(',').reverse().map((x) => x.trim()).join(' ') : staff}`;
    const people = PEOPLE.map((p) => [...p]);
    if (later)
        people[4][7] = '(805) 555-0199';
    const clients = csv(['Client ID', 'First name', 'Last name', 'DOB', 'Medi-Cal ID', 'Client status', 'Preferred language', 'Phone', 'OK to text', 'Portal password', 'Entered', 'Shoe size'], people.map((p, i) => [...p, 'secret', `0${i + 1}/05/2023`, '9']));
    const episodes = csv(['Case ID', 'Client ID', 'Program', 'Stage', 'Enrollment date', 'Closure date', 'Closure reason', 'Care manager'], [['E-1', 'C-1001', 'Enhanced Care Management', 'Enrolled', '05/01/2025', '', '', staff], ['E-4', 'C-1004', 'Enhanced Care Management', 'Closed', '02/01/2023', '', 'Moved out of area', 'Former, Fay']]);
    const visits = [['V-1', 'C-1001', '09/03/2026 10:00 AM', '45', staff, 'Completed', 'Yes'], ['V-2', 'C-1005', '09/04/2026 1:00 PM', '30', staff, 'Completed', 'Yes'], ['V-3', 'C-1001', '02/10/2027 9:00 AM', '60', staff, 'Scheduled', 'No'], ['V-9', 'C-9999', '09/05/2026 9:00 AM', '60', staff, 'Completed', 'No']];
    if (later) {
        visits.splice(2, 1);
        visits.push(['V-4', 'C-1005', '02/11/2027 9:00 AM', '60', staff, 'Scheduled', 'No']);
    }
    const notes = csv(['Note ID', 'Client ID', 'Type', 'Title', 'Author', 'Service date', 'Signed', 'Signature', 'Label', 'File name', 'Amends', 'Entered'], [['N-2', 'C-1001', 'Amendment', 'Amendment to visit note', staff, '09/03/2026', '09/05/2026 8:00 AM', signed, '', 'N-2.pdf', 'N-1', '09/05/2026'], ['N-1', 'C-1001', 'Progress note', 'Visit note', staff, '09/03/2026', '09/03/2026 4:10 PM', signed, '', 'N-1.pdf', '', '09/03/2026'], ['N-3', 'C-1004', 'Assessment', 'Intake assessment', 'Former, Fay', '02/01/2023', '02/02/2023', 'Signed by Fay Former', 'SUD program', 'N-3.pdf', '', '02/01/2023'], ['N-4', 'C-1005', 'Progress note', 'Phone call', staff, '08/01/2026', '08/01/2026', signed, 'Zone 9', 'N-4.pdf', '', '08/01/2026'], ['N-5', 'C-1005', 'Consent', 'Release of information', staff, '01/10/2026', '01/10/2026', 'Signed by member', '', 'missing.pdf', '', '01/10/2026']]);
    const auths = csv(['Auth ID', 'Client ID', 'Payer', 'Auth status', 'Procedure code', 'Start date', 'End date', 'Units approved', 'Units used'], [['A-1', 'C-1001', payer, 'Approved', 'G9012', '05/01/2026', '04/30/2027', '144', '52']]);
    const claims = csv(['Claim ID', 'Client ID', 'Payer', 'Claim number', 'Payer claim number', 'Claim status', 'Date of service', 'Procedure code', 'Units', 'Billed', 'Paid', 'Balance', 'Rendering', 'Denial reason'], [['CL-1', 'C-1001', payer, '5001', 'P-77', 'Paid', '08/03/2026', 'G9012', '3', '120.00', '120.00', '0', staff, ''], ['CL-2', 'C-1001', payer, '5002', 'P-78', 'Denied', '08/10/2026', 'G9012', '3', '120.00', '0', '120.00', staff, 'No authorization'], ['CL-3', 'C-1005', payer, '5003', '', 'Open', '09/01/2026', 'G9012', '2', '80.00', '0', '80.00', staff, '']]);
    const pdf = (n, l) => notePdf(n, l);
    const zip = buildZip([{ name: 'Documents/N-1.pdf', data: await pdf('Visit note', ['Member asked about housing.', 'Signed: Ana Rios']) }, { name: 'Documents/N-2.pdf', data: await pdf('Amendment', ['Corrects the length of the visit.']) }, { name: 'Documents/N-3.pdf', data: await pdf('Intake assessment', ['Fictional protected record.']) }, { name: 'Documents/N-4.pdf', data: await pdf('Phone call', later ? ['Fictional call.', 'Late change.'] : ['Fictional call.']) }, { name: 'Documents/loose scan.pdf', data: await pdf('Loose scan', ['Nobody knows whose this is.']) }, { name: 'Documents/broken.pdf', data: Buffer.from('not a pdf') }], new Date(0));
    return [{ name: 'clients.csv', data: clients }, { name: 'cases.csv', data: episodes }, { name: 'appointments.csv', data: csv(['Appointment ID', 'Client ID', 'Start time', 'Minutes', 'Staff', 'Appointment status', 'Documented'], visits) }, { name: 'notes.csv', data: notes }, { name: 'authorizations.csv', data: auths }, { name: 'claims.csv', data: claims }, { name: 'documents.zip', data: zip }];
}
