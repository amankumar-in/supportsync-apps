// Everything about a member that leaves the agency stands in the disclosure log (45 CFR 164.528). This looks at the code itself: a file that opens a door to the
// outside, or that hands a file about a member to somebody outside, writes its entry through the one writer, or stands here with the reason why it need not.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name)] : []));
const code = new Map(files('src').filter((f) => !/[\\/](scripts|objects)[\\/]/.test(f)).map((f) => [relative('src', f).replaceAll('\\', '/'), readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')]));
const WRITER = /\b(writeDisclosure|logDisclosure|sendOutside)\(/;

/** What a way out looks like in the code. */
const DOORS: Array<[string, RegExp]> = [
  ['opens a connection', /\bbeforeLeaving\(|\breachesOutside\(|\bSftpClient\(|\bfetch\(|fetchImpl[^:\w]*= fetch/], ['asks whether a payer or registry may get it', /\bsendGate\(/], ['faxes', /\bfaxAdapter\(/],
  ['queues a message', /\bqueueOutbox\(/], ['answers another system', /application\/fhir\+json|fhir-api\.js/], ['records a send', /createRecord\([^,]+, 'document_send'/],
];
/** The rule in the words of the law: payment, treatment and operations with a plan have records of their own (the claim, the request, the file); what the person gets is not a disclosure to others. */
const PAYMENT = 'Payment with the member’s own plan: the claim, the check or the file is itself the record of what was sent. 45 CFR 164.528(a)(1)(i)';
const NOTHING = 'No fact about a member’s care leaves: a time, a link or a code';
const WHY: Record<string, string> = {
  'modules/billing/claims.ts': PAYMENT, 'modules/billing/batch-work.ts': PAYMENT, 'modules/eligibility/service.ts': PAYMENT, 'modules/edi/adapter.ts': PAYMENT, 'modules/exchange/sftp.ts': PAYMENT, 'modules/exchange/send.ts': PAYMENT, 'modules/billing/status-inquiry.ts': PAYMENT, 'modules/edi/https-upload.ts': PAYMENT, 'modules/exchange/pickup.ts': 'Fetches files that plans left; nothing is sent',
  'modules/messaging/sender.ts': 'Carries what other places queued; a file about a member is never attached', 'modules/messaging/adapters.ts': 'As sender.ts', 'modules/workflow/messages.ts': NOTHING, 'modules/workflow/actions.ts': 'A web call of the agency’s own workflow; its data are checked for member facts there',
  'modules/assistant/provider.ts': 'The AI provider works for the agency; fictional records only without an agreement', 'modules/visits/speech.ts': 'Our own speech server',
  'modules/billing/statements.ts': 'A statement goes to the member', 'modules/documents/fax.ts': 'The fax service; documents/sharing.ts sends with it and writes the entry', 'modules/documents/http-esign.ts': 'Only asks whether fax is connected', 'modules/documents/http-files.ts': 'Only asks whether fax is connected',
  'modules/crisis/help.ts': 'The help numbers go to the person who wrote, nobody else', 'modules/learning/store.ts': 'Reads SupportSync’s own learning content; nothing about a member', 'modules/messaging/channel.ts': 'Only asks whether texting and email are connected',
  'modules/scheduling/voice.ts': 'A reminder call to the member’s own number, which says nothing until a key is pressed', 'modules/visits/media.ts': 'Opens and closes the room of a visit on the media server; no record goes with it',
  'modules/export/bulk-fhir.ts': 'Every member goes through `everything` in fhir-api.ts, which writes the entry', 'routes/fhir.ts': 'Only passes on to fhir-api.ts and bulk-fhir.ts', 'modules/health-exchange/receive.ts': 'Takes records in',
  'modules/developer/webhooks.ts': 'An event holds the record ID and the time, nothing about a person', 'modules/developer/actions.ts': 'Only asks whether events leave',
  'modules/planforms/blanks.ts': 'Looks up a plan’s public form', 'modules/planforms/library/watch.ts': 'Looks up a plan’s public form', 'modules/platform-console/outside.ts': 'The check itself', 'modules/platform-console/send-gate.ts': 'The check itself',
  'modules/platform-console/tenants/admin-recovery.ts': 'an administrator’s way back into their own account; about staff, no member',
  'modules/platform-console/health.ts': 'Tells Operators about the system', 'modules/platform-console/service.ts': 'Calls the Operators on duty', 'modules/messaging/notify.ts': 'Staff only: a neutral notice or a code', 'modules/messaging/template-tools.ts': 'A test of a template to the person who writes it, with sample words', 'modules/platform-console/onboarding/projects.ts': 'Staff only', 'modules/platform-console/tenants/provision.ts': 'Staff only',
  'modules/compliance/outages.ts': 'Tells staff the system is back; the email names no person and no record', 'modules/messaging/connections.ts': 'Only asks whether texts and email leave; administrators get a notice',
  'auth/held-link.ts': 'Only asks whether email leaves', 'modules/workforce/access.ts': 'Staff only', 'modules/portal/recovery.ts': 'Staff only; a member gets a code from messaging/send.ts', 'modules/platform-console/readiness/assign.ts': 'Staff only', 'modules/platform-console/readiness/questionnaire.ts': 'Staff only',
  'modules/documents/sign-identity.ts': 'A signer’s own sign-in or ID check: the service gets a number, and nothing about the document, the agency or care',
  'modules/documents/sealer.ts': 'The seal service gets a hash and nothing it could be read from',
  'modules/documents/public-files.ts': 'Sends an invited person their code; only documents about no member can be shared this way',
  'modules/partners/access.ts': NOTHING, 'modules/partners/users.ts': NOTHING, 'modules/partners/links.ts': 'The link names nobody; clinical/referrals.ts sends the referral and writes the entry', 'modules/intake/web-referral.ts': 'A receipt with a number to whoever filled in the form', 'modules/visits/phone-line.ts': 'Rings a phone; the call names no member and no agency',
  'auth/sso-protocols.ts': 'Asks the agency’s own identity provider who a staff member is', 'modules/eligibility/batch-files.ts': PAYMENT,
  'modules/setup/features.ts': 'Only says whether a feature can be used',
  'modules/planforms/methods.ts': 'Only says which way a plan takes; the send is in planforms/steps.ts',
  'modules/scheduling/guests.ts': NOTHING, 'modules/scheduling/classes.ts': NOTHING, 'modules/scheduling/notify.ts': NOTHING, 'modules/scheduling/requests.ts': NOTHING, 'modules/scheduling/jobs.ts': NOTHING, 'modules/scheduling/tables.ts': NOTHING, 'modules/scheduling/booking.ts': NOTHING, 'modules/scheduling/booking-verify.ts': NOTHING,
  'modules/edi/collect-job.ts': 'Fetches files that payers left; nothing is sent', 'modules/integrations/catalog.ts': 'Only asks whether fax is connected', 'modules/messaging/service.ts': 'Only asks whether texts leave; sender.ts sends them',
  'modules/rx/network.ts': 'A prescription goes to the pharmacy for treatment and stands in the prescription’s own history; no network is connected',
  'modules/visits/share.ts': NOTHING, 'routes/portal.ts': NOTHING, 'modules/documents/esign.ts': 'A link to sign: the signer is the member, their helper or staff',
};
describe('what leaves the agency about a member', () => {
  const found = [...code].flatMap(([f, text]) => { const how = DOORS.filter(([, re]) => re.test(text)).map(([n]) => n); return how.length ? [{ f, how, writes: WRITER.test(text) }] : []; });
  it('is written to the disclosure log, or the reason why not is known', () => {
    expect(found.filter((x) => !x.writes && !WHY[x.f]).map((x) => `${x.f}: ${x.how.join(', ')}`)).toEqual([]);
  });
  it('has no reason left for a file that is gone', () => { expect(Object.keys(WHY).filter((f) => !found.some((x) => x.f === f))).toEqual([]); });
  it('has one writer', () => { expect([...code].filter(([f, t]) => f !== 'modules/compliance/disclosures.ts' && /(createRecord|sysCreate)\([^)]*?'disclosure'|insert into o_disclosure\b/.test(t)).map(([f]) => f)).toEqual([]); });
});
