// Every service and system an agency is connected to, or can be: what it does, what it is given, where it is set up and whether it works now. The facts come from the
// modules that use each connection; nothing is set up twice here. Precedents: Zapier's app connections (state, test, reconnect), Workato's connection page, Epic's interface monitor.
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { usDays } from '../../lib/words.js';
import type { RecordRow } from '../../platform/types.js';
import { virusScanner } from '../documents/storage.js';
import { isAway } from '../assistant/away.js';
import { providerReady, processor } from '../assistant/provider.js';
import { assistantSettings } from '../assistant/settings.js';
import { transportStatus } from '../billing/transports.js';
import { providerFor } from '../documents/sign-identity.js';
import { sealFile, sealService } from '../documents/sealer.js';
import { faxAdapter } from '../documents/fax.js';
import { partnerOf, readiness, type EdiTransaction } from '../edi/adapter.js';
import { FOLDER_ROUTES } from '../exchange/connections.js';
import { eligibilitySettings, transportFor } from '../eligibility/service.js';
import { caqhCredentials } from '../eligibility/transports.js';
import { connected as registryConnected, registrySettings } from '../immunizations/registry.js';
import { channelOf } from '../messaging/channel.js';
import { processorFor } from '../billing/processor.js';
import type { Service } from '../platform-console/processors.js';
import { switchedOff, type SwitchKey } from '../platform-console/switches.js';
import { isFictionalOnly, platformInfo } from '../platform-console/tenant-info.js';
import { network } from '../rx/network.js';
import { providers as calendarProviders } from '../scheduling/sync/engine.js';
import { mediaProvider } from '../visits/media.js';
import { visitSettings } from '../visits/settings.js';
import { speechHealth, speechStatus } from '../visits/speech.js';
import { lineMode } from '../visits/phone-line.js';

export const GROUPS = { communication: 'Communication', payers: 'Payers and clearinghouses', clinical: 'Clinical', calendars: 'Calendars', ai: 'Video and AI', automation: 'Automation', files: 'Files' } as const;
export type Group = keyof typeof GROUPS;
/** connected: real work goes through it. test: set up, but only test or simulated work. missing: something is still needed. off: the agency chose not to use it. paused: stopped by SupportSync for now. */
export type State = 'connected' | 'test' | 'missing' | 'off' | 'paused';
export interface Now { state: State; /** One sentence about it. */ note: string; provider?: string | null; needs?: string[]; facts?: Array<[string, string]> }
export interface Connector {
  key: string; name: string; group: Group; does: string; shares: string; module: string;
  /** Who can finish the setup: the agency on `setup`, or SupportSync on the server. */
  by: 'agency' | 'supportsync' | 'person'; setup: { label: string; to: string; permission: string } | null;
  link?: string; ref?: string; switch?: SwitchKey; /** Sends to payers, plans or a registry: needs the written go-ahead for real sending. */ goAhead?: true;
  test?: 'partner' | 'speech' | 'registry';
  /** The kind of company in SupportSync's register of outside services whose agreement covers it (PLAT-229). */ service?: Service;
  /** An agreement of the connection's own: what is on record. */ signed?: string;
  now: (ctx: Ctx) => Promise<Now> | Now;
}
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v)); const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

const channel = (key: 'sms' | 'email') => async (ctx: Ctx): Promise<Now> => {
  const s = await channelOf(ctx.agency.id, key); const facts: Array<[string, string]> = s.from ? [['Sent from', s.from]] : [];
  if (s.connected) return { state: 'connected', provider: s.provider, note: s.message, facts };
  return s.mode === 'simulator' ? { state: 'test', provider: s.provider ?? 'Simulator', note: s.provider ? s.message : 'Messages are simulated and reach no one.', facts } : { state: 'missing', note: s.message, needs: ['An account with the messaging service'] };
};
const calendar = (provider: string, name: string): Connector => ({
  key: `calendar_${provider}`, name, group: 'calendars', module: 'scheduling', by: 'person', link: 'calendars', ref: provider, switch: 'calendars', setup: { label: 'Calendar settings', to: '/settings/calendar', permission: 'calendar_event.view' },
  does: 'Staff see appointments in their own calendar, and SupportSync sees their busy times.', shares: 'Appointment times. Titles only if the user turns them on. No member names.',
  now: async (ctx) => {
    const p = calendarProviders(ctx).find((x) => x.provider === provider); if (!p?.available) return { state: 'missing', note: 'Not set up on this server.', needs: ['App registration with the calendar provider'] };
    const [c] = await query<{ n: number; wait: number }>(`select count(*)::int as n, count(*) filter (where needs_sign_in)::int as wait from calendar_connection where agency_id = $1 and provider = $2`, [ctx.agency.id, provider]);
    const facts: Array<[string, string]> = [['Connected calendars', String(c!.n)], ...(c!.wait ? [['Must sign in again', String(c!.wait)] as [string, string]] : [])];
    return c!.n ? { state: 'connected', note: `${n(c!.n, 'calendar')} connected.`, facts } : { state: 'off', note: p.allowed ? 'No one has connected a calendar.' : 'Not allowed by the agency’s scheduling rules.', facts };
  },
});

/** A connection SupportSync means to offer and has no company for yet (PLAT-230): listed, so nobody takes it for one that works. */
const planned = (key: string, name: string, group: Group, module: string, does: string, shares: string, meanwhile: string): Connector => ({
  key, name, group, module, by: 'supportsync', setup: null, does, shares, signed: 'Not signed. No company is chosen.',
  now: () => ({ state: 'missing', note: meanwhile, needs: ['A company chosen and its agreement signed'] }),
});

const FIXED: Connector[] = [
  { key: 'sms', service: 'texting', name: 'Texting', group: 'communication', module: 'messaging', by: 'supportsync', link: 'sms', switch: 'texting', setup: { label: 'SMS and email providers', to: '/setup/messaging', permission: 'setup.integrations' }, does: 'Reminders, two-way texts and broadcasts to members who agreed to texts.', shares: 'Phone number and message text.', now: channel('sms') },
  { key: 'email', service: 'email', name: 'Email', group: 'communication', module: 'messaging', by: 'supportsync', link: 'email', switch: 'email', setup: { label: 'SMS and email providers', to: '/setup/messaging', permission: 'setup.integrations' }, does: 'Emails to members, helpers, partners and staff.', shares: 'Email address and message text.', now: channel('email') },
  { key: 'fax', service: 'fax', name: 'Fax', group: 'communication', module: 'documents', by: 'supportsync', switch: 'fax', setup: null, does: 'Sends documents to a fax number.', shares: 'Fax number and the document.', now: () => { const s = faxAdapter().status(); return s.connected ? { state: 'connected', provider: faxAdapter().name, note: s.detail } : { state: 'missing', note: 'Staff send faxes manually and record them on the document.', needs: ['An account with a fax service'] }; } },
  { key: 'scanners', name: 'Scanners and incoming fax', group: 'communication', module: 'documents', by: 'agency', setup: { label: 'Scanners and fax', to: '/admin/documents?tab=arrivals', permission: 'setup.customize' }, does: 'A scanner’s folder or a fax service hands files into the unfiled queue.', shares: 'Nothing. Files only arrive.',
    now: async (ctx) => { const keys = await query<{ name: string; last_used_at: Date | null }>(`select name, last_used_at from doc_intake_key where agency_id = $1 and revoked_at is null order by name`, [ctx.agency.id]); return keys.length ? { state: 'connected', note: `${n(keys.length, 'connection')}.`, facts: keys.slice(0, 20).map((k) => [k.name, k.last_used_at ? 'Used' : 'Never used']) } : { state: 'off', note: 'Staff upload scans and faxes by hand.' }; } },
  { key: 'virus_check', name: 'Virus check', group: 'communication', module: 'documents', by: 'supportsync', setup: { label: 'Virus check', to: '/admin/documents?tab=stopped', permission: 'setup.customize' }, does: 'Checks every file before it is saved.', shares: 'The file, with a scanner on SupportSync’s own server.',
    now: async () => { const s = virusScanner(); if (!s.connected) return { state: 'missing', note: 'Files are kept and marked as not checked.', needs: ['The virus scanner on the server'] }; return !s.answers || (await s.answers()) ? { state: 'connected', provider: s.name, note: 'Every file is checked before it is saved.' } : { state: 'missing', provider: s.name, note: 'The scanner does not answer, so new files are refused.', needs: ['The virus scanner on the server'] }; } },
  { key: 'signer_sso', name: 'Signer sign-in', group: 'communication', module: 'documents', by: 'supportsync', setup: null, does: 'Signers show who they are with an account they already have, such as a work or government account.', shares: 'A request number. The service returns the signer’s email address.',
    now: () => { const p = providerFor('sso'); return p ? { state: 'connected', provider: p.name, note: 'Offered as an identity check on signature requests.' } : { state: 'missing', note: 'Signature requests offer the other identity checks.', needs: ['An account with a sign-in service'] }; } },
  { key: 'signer_id', name: 'Government ID check for signers', group: 'communication', module: 'documents', by: 'supportsync', setup: null, does: 'Checks a signer’s government ID and compares the name and date of birth.', shares: 'A request number. The service returns the name and date of birth on the ID.',
    now: () => { const p = providerFor('id_check'); return p ? { state: 'connected', provider: p.name, note: 'Offered as an identity check on signature requests.' } : { state: 'missing', note: 'Signature requests offer the other identity checks.', needs: ['An account with an ID check service'] }; } },
  { key: 'seal', name: 'Digital seal on signed copies', group: 'communication', module: 'documents', by: 'supportsync', setup: null, does: 'Seals each finished copy with a certificate, so any PDF reader shows whether it was changed.', shares: 'A hash of the copy. The document is never sent.',
    now: () => { const s = sealService(); if (s) return { state: 'connected', provider: s.name, note: 'Every finished copy is sealed.' }; return sealFile() ? { state: 'connected', provider: 'Certificate on the server', note: 'Every finished copy is sealed.' } : { state: 'missing', note: 'Signed copies carry a certificate of completion and no digital seal.', needs: ['An account with a trust service'] }; } },
  { key: 'eligibility', name: 'Eligibility checks', group: 'payers', module: 'eligibility', by: 'agency', link: 'eligibility', switch: 'eligibility', goAhead: true, setup: { label: 'Eligibility', to: '/eligibility', permission: 'eligibility_check.view' }, does: 'Asks payers whether a member is covered (270/271).', shares: 'Name, date of birth, member ID and date of service.',
    now: async (ctx) => {
      const s = await eligibilitySettings(ctx); const payers = await query<Record<string, unknown>>(`select * from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active'`, [ctx.agency.id]);
      const by = new Map<string, number>(); for (const p of payers) { const t = transportFor(p as never, s); by.set(t, (by.get(t) ?? 0) + 1); }
      const WORDS: Record<string, string> = { stedi: 'Stedi clearinghouse', caqh_core: 'Direct to payer', manual: 'By hand', simulator: 'Simulator' }; const facts = [...by].map(([k, c]) => [WORDS[k] ?? k, n(c, 'payer')] as [string, string]);
      const needs = [...(by.has('stedi') && !process.env.STEDI_API_KEY ? ['The clearinghouse key on the server'] : []), ...(by.has('caqh_core') && !payers.some((p) => caqhCredentials(process.env, text(p.eligibility_credential_key) || null)) ? ['The payer’s sign-in on the server'] : [])];
      if (needs.length) return { state: 'missing', note: 'Checks by this connection cannot be sent yet.', needs, facts }; if (by.has('stedi') || by.has('caqh_core')) return { state: 'connected', provider: by.has('stedi') ? WORDS.stedi : WORDS.caqh_core, note: 'Checks are sent electronically.', facts };
      return by.has('simulator') ? { state: 'test', provider: 'Simulator', note: 'Answers are simulated.', facts } : { state: 'off', note: 'Coverage is checked manually.', facts };
    } },
  { key: 'clearinghouse', service: 'clearinghouse', name: 'Claims clearinghouse', group: 'payers', module: 'billing', by: 'supportsync', link: 'claims', switch: 'claims', goAhead: true, setup: { label: 'Billing setup', to: '/billing/setup/connections', permission: 'payer_contract.view' }, does: 'Sends claims (837) and receives acknowledgments.', shares: 'Everything on the claim.', now: () => { const s = transportStatus().find((t) => t.key === 'stedi')!; return s.ok ? { state: 'connected', provider: s.label, note: 'Claims can be sent through the clearinghouse.' } : { state: 'missing', note: 'Claim files are downloaded and uploaded manually, or sent through a trading partner connection.', needs: ['The clearinghouse key on the server'] }; } },
  { key: 'immunizations', name: 'Immunization registry', group: 'clinical', module: 'clinical', by: 'agency', link: 'immunizations', switch: 'immunizations', goAhead: true, test: 'registry', setup: { label: 'Immunization registry', to: '/clinical/immunization-registry', permission: 'immunization.view' }, does: 'Reports vaccines to the state registry (CAIR2).', shares: 'Name, date of birth, address and the vaccine.',
    now: (ctx) => { const s = registrySettings(ctx.agency); if (!s.on) return { state: 'off', note: 'Reporting is off.' }; if (registryConnected(s)) return { state: 'connected', provider: 'CAIR2', note: s.auto ? 'Vaccines are reported automatically.' : 'Vaccines are reported when staff send them.' };
      return { state: 'missing', note: 'Reporting is on but cannot send yet.', needs: [...(s.endpoint ? [] : ['Web service address from the registry']), ...(s.facility ? [] : ['Sending facility ID']), ...(s.endpoint && s.facility ? ['The registry sign-in on the server'] : [])] }; } },
  { key: 'prescribing', service: 'prescribing', name: 'Electronic prescribing', group: 'clinical', module: 'clinical', by: 'supportsync', switch: 'prescribing', setup: { label: 'Prescribing', to: '/admin/prescribing', permission: 'setup.customize' }, does: 'Sends prescriptions to pharmacies and checks interactions and coverage.', shares: 'Name, date of birth, address, medication and pharmacy.', now: () => (network().connected ? { state: 'connected', provider: network().name, note: 'Prescriptions are sent electronically.' } : { state: 'missing', note: 'Prescriptions are printed or called in.', needs: ['Contract with a prescribing network', 'Identity proofing of each prescriber'] }) },
  { key: 'health_apps', name: 'Health record apps (FHIR)', group: 'clinical', module: 'clinical', by: 'agency', link: 'health_apps', setup: { label: 'Health record connections', to: '/admin/health-records', permission: 'setup.integrations' }, does: 'Members’ health apps, staff apps and partner systems read records.', shares: 'What the app’s scopes and the member’s consents allow.',
    now: async (ctx) => { const apps = await query<{ name: string; last_used_at: Date | null }>(`select name, last_used_at from fhir_app where agency_id = $1 and status = 'active' order by name`, [ctx.agency.id]); return apps.length ? { state: 'connected', note: `${n(apps.length, 'app')} connected.`, facts: apps.slice(0, 20).map((a) => [a.name, a.last_used_at ? 'Used' : 'Never used']) } : { state: 'off', note: 'No app is connected.' }; } },
  { key: 'hl7_feed', name: 'Admission, result and appointment messages (HL7 version 2)', group: 'clinical', module: 'clinical', by: 'agency', link: 'hl7', setup: { label: 'Health record connections', to: '/admin/health-records', permission: 'setup.integrations' }, does: 'A hospital, laboratory or exchange sends messages as things happen. They wait under Outside records until staff file them.', shares: 'Nothing about members goes out: each delivery is only acknowledged.',
    now: async (ctx) => { const systems = await query<{ name: string; last_used_at: Date | null }>(`select name, last_used_at from fhir_app where agency_id = $1 and status = 'active' and kind = 'system' and may_send order by name`, [ctx.agency.id]); return systems.length ? { state: 'connected', note: `${n(systems.length, 'partner system')} may send messages.`, facts: systems.slice(0, 20).map((a) => [a.name, a.last_used_at ? 'Used' : 'Never used']) } : { state: 'off', note: 'No partner system may send messages.' }; } },
  calendar('google', 'Google Calendar'), calendar('microsoft', 'Microsoft 365 calendar'), calendar('caldav', 'Apple or CalDAV calendar'),
  { key: 'video', service: 'media', name: 'Video connection', group: 'ai', module: 'telehealth', by: 'supportsync', switch: 'video', setup: { label: 'Video visits', to: '/admin/video-visits', permission: 'setup.customize' }, does: 'Carries audio and video between people in a video visit.', shares: 'Audio and video are encrypted. Nothing is stored.', now: () => { const m = mediaProvider(); const relay = m.clientConfig('check', 0).relayConfigured; return { state: relay ? 'connected' : 'missing', provider: m.label, note: relay ? 'Visits connect on any network.' : 'Visits work, but may not connect behind a strict firewall.', needs: relay ? [] : ['A relay server (TURN)'], facts: [['People in one visit', `Up to ${m.maxParticipants}`]] }; } },
  { key: 'phone_line', service: 'texting', name: 'Agency phone line', group: 'ai', module: 'telehealth', by: 'supportsync', link: 'phone_line', switch: 'calls', setup: { label: 'Video visits', to: '/admin/video-visits', permission: 'setup.customize' }, does: 'Calls members from the agency’s number for phone visits and appointment reminders.', shares: 'The member’s phone number.',
    now: (ctx) => { const number = visitSettings(ctx.agency).phoneLine; const mode = lineMode(number); return mode === 'live' ? { state: 'connected', provider: 'Twilio', note: 'Phone visits can be called from the agency line.', facts: [['Number', number!]] } : mode === 'simulated' ? { state: 'test', provider: 'Simulator', note: 'Calls are simulated.' } : { state: 'missing', note: 'Staff call from their own phones.', needs: [...(number ? [] : ['The agency’s phone number']), 'A phone service on the server'] }; } },
  { key: 'speech', service: 'speech', name: 'Speech-to-text', group: 'ai', module: 'telehealth', by: 'supportsync', link: 'speech', test: 'speech', setup: { label: 'Video visits', to: '/admin/video-visits?tab=recording', permission: 'setup.customize' }, does: 'Transcribes recordings and dictations for notes.', shares: 'The recording audio.',
    now: async (ctx) => { const s = visitSettings(ctx.agency); const now = speechStatus(ctx.agency, s); if (s.speechToText === 'none') return { state: 'off', note: 'Transcription is off.' }; if (!now.connected) return { state: 'missing', note: 'Recordings are kept without a transcript.', needs: ['The speech service on the server'] }; if (now.test) return { state: 'test', provider: 'Simulator', note: 'Transcripts are simulated.' }; const h = await speechHealth(); return h.ok ? { state: 'connected', provider: now.label, note: 'Transcripts are made on SupportSync’s own server.' } : { state: 'missing', provider: now.label, note: h.error ?? 'The speech service isn’t responding.', needs: ['The speech service has to run'] }; } },
  { key: 'assistant', service: 'ai', name: 'Assistant and AI writing', group: 'ai', module: 'assistant', by: 'supportsync', link: 'assistant', switch: 'ai', setup: { label: 'Assistant', to: '/admin/assistant', permission: 'setup.agency' }, does: 'Answers in the chat, writing help and prepared drafts.', shares: 'Data the user can view, without names where possible.',
    now: (ctx) => { const p = processor(); if (!assistantSettings(ctx.agency).on) return { state: 'off', note: 'Your agency has turned the assistant off.' }; if (!providerReady()) return { state: 'missing', note: 'The AI service is not connected.', needs: ['The AI service key on the server'] }; if (isAway()) return { state: 'missing', provider: p.name, note: 'The AI service is unavailable right now. SupportSync was told.' }; if (!p.approvedForMemberData && !isFictionalOnly(ctx.agency)) return { state: 'missing', note: 'The AI service has no agreement for member data.', needs: ['An agreement for member data'] }; return { state: 'connected', provider: p.name, note: 'The assistant is on.', facts: [['Agreement for member data', p.approvedForMemberData ? 'Signed' : 'None. Fictional records only.']] }; } },
  { key: 'api', name: 'API', group: 'automation', module: 'core', by: 'agency', link: 'api', setup: { label: 'API', to: '/admin/api', permission: 'setup.integrations' }, does: 'Other systems of the agency and its partners read and change records with a key.', shares: 'The record types each key was given. Restricted records are never returned.',
    now: async (ctx) => { const keys = await query<{ name: string; state: string; last_used_at: Date | null }>(`select name, state, last_used_at from api_key where agency_id = $1 and kind = 'key' and state in ('active', 'waiting') order by name`, [ctx.agency.id]); const on = keys.filter((k) => k.state === 'active'); return !keys.length ? { state: 'off', note: 'No API key has been made.' } : !on.length ? { state: 'missing', note: `${n(keys.length, 'key')} ${keys.length === 1 ? 'waits' : 'wait'} for approval.`, needs: ['Approval by the privacy officer'] } : { state: isFictionalOnly(ctx.agency) ? 'test' : 'connected', note: `${n(on.length, 'key')} ${on.length === 1 ? 'is' : 'are'} active.`, facts: on.slice(0, 20).map((k) => [k.name, k.last_used_at ? 'Used' : 'Never used']) }; } },
  { key: 'webhooks', name: 'Webhooks', group: 'automation', module: 'core', by: 'agency', link: 'webhooks', setup: { label: 'Webhooks', to: '/admin/api?tab=webhooks', permission: 'setup.integrations' }, does: 'Another system hears at once when something happens.', shares: 'The event, the record’s ID and the time. No member details.',
    now: async (ctx) => { const all = await query<{ name: string; state: string; failing: boolean }>(`select name, state, failing_since is not null as failing from api_webhook where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]); if (!all.length) return { state: 'off', note: 'No webhook has been added.' }; const on = all.filter((w) => w.state === 'on'); return { state: !on.length ? 'missing' : isFictionalOnly(ctx.agency) ? 'test' : 'connected', note: on.length ? `${n(on.length, 'webhook')} ${on.length === 1 ? 'is' : 'are'} on.` : 'Every webhook is paused.', facts: all.slice(0, 20).map((w) => [w.name, w.state === 'paused' ? 'Paused' : w.failing ? 'Not answering' : 'On']) }; } },
  { key: 'rule_calls', name: 'Calls of automation rules', group: 'automation', module: 'workflow', by: 'agency', link: 'rule_calls', switch: 'webhooks', setup: { label: 'Destinations', to: '/setup/automation?tab=reach', permission: 'automation.build' }, does: 'An automation rule tells another system that something changed.', shares: 'The record’s ID and the names of changed fields. No member details.',
    now: async (ctx) => { const [r] = await query<{ n: number }>(`select count(*)::int as n from auto_rule where agency_id = $1 and enabled and deleted_at is null and (body->'actions' @> '[{"type":"webhook"}]' or body->'otherwise' @> '[{"type":"webhook"}]')`, [ctx.agency.id]); return !r!.n ? { state: 'off', note: 'No automation rule calls another system.' } : { state: isFictionalOnly(ctx.agency) ? 'test' : 'connected', note: `${n(r!.n, 'rule')} ${r!.n === 1 ? 'calls' : 'call'} another system.` }; } },
  { key: 'payments', name: 'Card and bank payments', group: 'payers', module: 'billing', by: 'supportsync', setup: { label: 'Billing setup', to: '/billing/setup', permission: 'payer_contract.view' }, does: 'Members pay what they owe by card or bank.', shares: 'The amount. Card numbers are typed only on the payment company’s own page.',
    now: (ctx) => { const p = processorFor(ctx); return !p.connected ? { state: 'missing', note: 'No payment company is connected. Cash, checks and money orders can be taken.', needs: ['A payment company chosen and the agency’s merchant account'] } : p.test ? { state: 'test', provider: p.status().label, note: p.status().detail } : { state: 'connected', provider: p.status().label, note: p.status().detail }; } },
  planned('accounting', 'Accounting software', 'payers', 'billing', 'Sends money received and owed to the accounting books.', 'Amounts, dates and account codes. No health information.', 'Not connected. Billing lists can be exported to a spreadsheet.'),
  planned('labs', 'Laboratory', 'clinical', 'clinical', 'Sends lab orders and receives results.', 'The member’s identity, the order and the result.', 'Not connected. A result file can be read in under Outside records.'),
  planned('hie', 'Hospital admission and discharge notices', 'clinical', 'clinical', 'A health information exchange tells the care team that a member was admitted or discharged.', 'The member’s identity, the hospital and the dates.', 'No ready-made connector. An exchange that sends HL7 messages can deliver them to a partner system connection.'),
  planned('automation_apps', 'Zapier, Workato and Make', 'automation', 'workflow', 'Automation services pass events to other software.', 'What the rule that calls them sends.', 'No ready-made connector. A webhook in an automation rule can call them.'),
];

const ROUTES: Record<string, string> = { sftp: 'Secure file transfer (SFTP)', ftps: 'Encrypted FTP (FTPS)', https: 'Upload over HTTPS', core: 'Real-time (CAQH CORE)', stedi: 'Stedi clearinghouse', availity: 'Availity mailbox', manual: 'By hand' };
const listed = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.replace(/[{}"]/g, '').split(',').filter(Boolean) : []);
export const EVERY: Record<string, string> = { hour: 'Every hour', day: 'Every day' };
/** Each trading partner connection stands in the list by its own name, with what is still missing for each transaction it lists. */
function partnerConnector(r: RecordRow & { payer: string; signed: string | null }): Connector {
  const files = FOLDER_ROUTES.includes(text(r.route ?? 'sftp'));
  return {
    key: `partner_${r.id}`, name: text(r.name), group: 'payers', module: 'core', by: 'agency', link: 'partners', ref: r.id, switch: 'plan_files', goAhead: true, ...(files ? { test: 'partner' as const } : {}),
    setup: { label: 'Trading partner connections', to: `/exchange/connections/${r.id}`, permission: 'exchange_connection.view' }, does: `Exchanges files with ${r.payer}.`, signed: r.signed ? `Trading partner agreement signed ${usDays(r.signed)}` : 'No signed trading partner agreement on record', shares: `Members’ information in ${listed(r.transactions).map((t) => t.toUpperCase()).join(', ') || 'the plan’s'} files.`,
    now: async (ctx) => {
      const list = listed(r.transactions); const partner = await partnerOf(ctx, r); const needs = [...new Set((list.length ? list : ['mif']).flatMap((t) => readiness(partner, t as EdiTransaction)))]; const live = r.usage === 'P';
      const certified = listed(r.certified).filter((t) => list.includes(t));
      const facts: Array<[string, string]> = [['Payer', r.payer], ['Direction', [r.outbound_folder || !files ? 'Sent' : '', r.inbound_folder || !files ? 'Received' : ''].filter(Boolean).join(' and ').replace(' Received', ' received') || 'No folder set'], ...(files ? [['Files collected', EVERY[text(r.collect_every)] ?? 'By hand'] as [string, string]] : []), ['Mode', live ? 'Production' : 'Test'], ['Agreement', r.signed ? `Signed ${usDays(r.signed)}` : 'Not recorded']];
      const paper = [...(live && !r.agreement_signed_on ? ['The signed trading partner agreement'] : []), ...(live && list.length && !certified.length ? ['Certification of a transaction by the payer'] : [])];
      const base = { provider: ROUTES[text(r.route ?? 'sftp')] ?? null, facts };
      if (r.status === 'inactive') return { ...base, state: 'off', note: 'The connection is inactive.' }; if (needs.length || paper.length) return { ...base, state: 'missing', note: 'Files cannot be exchanged yet.', needs: [...needs, ...paper].map((x) => x.charAt(0).toUpperCase() + x.slice(1)) };
      return live ? { ...base, state: 'connected', note: 'Files are exchanged.' } : { ...base, state: 'test', note: 'Only test files are sent.' };
    },
  };
}
export async function connectors(ctx: Ctx): Promise<Connector[]> {
  const partners = await query<RecordRow & { payer: string; signed: string | null }>(`select x.*, coalesce(p.name, 'a payer') as payer, to_char(x.agreement_signed_on, 'YYYY-MM-DD') as signed from o_exchange_connection x left join o_payer p on p.id = x.payer_id where x.agency_id = $1 and x.deleted_at is null order by lower(x.name)`, [ctx.agency.id]);
  const at = FIXED.findIndex((c) => c.key === 'clearinghouse') + 1; return [...FIXED.slice(0, at), ...partners.map(partnerConnector), ...FIXED.slice(at)];
}
/** What stands above the connection's own state: an off switch, a fictional agency, no go-ahead for real sending. */
export async function stateOf(ctx: Ctx, c: Connector): Promise<Now> {
  const own = await c.now(ctx); const off = c.switch ? await switchedOff(c.switch, ctx.agency.id) ?? await switchedOff('read_only', ctx.agency.id) : null; if (off && own.state !== 'off') return { ...own, state: 'paused', note: off.message };
  if (own.state !== 'connected' || !c.goAhead) return own; if (isFictionalOnly(ctx.agency)) return { ...own, state: 'test', note: 'Simulated. This agency holds fictional records only.' };
  return platformInfo(ctx.agency).goAhead ? own : { ...own, state: 'missing', note: 'Real sending is not switched on for your agency.', needs: ['SupportSync’s go-ahead for real sending'] };
}
