// The sending rules, with fictional people and a fictional agency.
import { describe, expect, it } from 'vitest';
import {
  businessDaysAfter, CHECK_ORDER, classifyInbound, composeOutside, detectDetails, evaluateSend, firstResponseDue, frequencyCheck, isAway, matchAssignRule, mentionIds, pickVariant,
  quietHours, renderTemplate, retryDelayMs, type SendInput, slaState, smsSegments, zonedTime,
} from '../../src/modules/messaging/rules.js';

const LA = 'America/Los_Angeles';
const NY = 'America/New_York';
const at = (iso: string) => new Date(iso);

describe('quiet hours', () => {
  it('holds a text at 8:27 pm Pacific until 9 am the next morning', () => {
    const r = quietHours(at('2026-12-20T04:27:00Z'), LA, '19:00', '09:00');
    expect(r.quiet).toBe(true);
    expect(r.allowedAt.toISOString()).toBe('2026-12-20T17:00:00.000Z');
  });
  it('after midnight the window ends the same morning', () => {
    const r = quietHours(at('2026-12-20T10:30:00Z'), LA, '19:00', '09:00'); // 2:30 am Pacific
    expect(r.quiet).toBe(true);
    expect(r.allowedAt.toISOString()).toBe('2026-12-20T17:00:00.000Z');
  });
  it('allows the daytime, including the minute quiet hours end and not the minute they start', () => {
    expect(quietHours(at('2026-12-20T20:00:00Z'), LA, '19:00', '09:00').quiet).toBe(false); // noon
    expect(quietHours(at('2026-12-20T17:00:00Z'), LA, '19:00', '09:00').quiet).toBe(false); // 9:00 am
    expect(quietHours(at('2026-12-20T16:59:00Z'), LA, '19:00', '09:00').quiet).toBe(true); // 8:59 am
    expect(quietHours(at('2026-12-21T03:00:00Z'), LA, '19:00', '09:00').quiet).toBe(true); // 7:00 pm
    expect(quietHours(at('2026-12-21T02:59:00Z'), LA, '19:00', '09:00').quiet).toBe(false); // 6:59 pm
  });
  it('uses the person’s own time zone: the same instant is quiet in New York and not in Los Angeles', () => {
    const instant = at('2026-12-21T01:30:00Z'); // 8:30 pm Eastern, 5:30 pm Pacific
    const ny = quietHours(instant, NY, '19:00', '09:00');
    expect(ny.quiet).toBe(true);
    expect(ny.allowedAt.toISOString()).toBe('2026-12-21T14:00:00.000Z'); // 9 am Eastern
    expect(quietHours(instant, LA, '19:00', '09:00').quiet).toBe(false);
  });
  it('handles a window inside one day', () => {
    const r = quietHours(at('2026-12-20T21:00:00Z'), LA, '12:00', '14:00'); // 1 pm
    expect(r.quiet).toBe(true);
    expect(r.allowedAt.toISOString()).toBe('2026-12-20T22:00:00.000Z');
    expect(quietHours(at('2026-12-20T23:00:00Z'), LA, '12:00', '14:00').quiet).toBe(false);
  });
  it('lands on the right instant across the spring clock change', () => {
    // 11 pm Pacific on Saturday 7 March 2026 (PST); clocks jump at 2 am; 9 am Sunday is PDT (UTC-7).
    const r = quietHours(at('2026-03-08T07:00:00Z'), LA, '19:00', '09:00');
    expect(r.allowedAt.toISOString()).toBe('2026-03-08T16:00:00.000Z');
    expect(zonedTime(2026, 11, 1, 9, 0, LA).toISOString()).toBe('2026-11-01T17:00:00.000Z'); // autumn change, back to PST
  });
  it('crosses the end of the month and year', () => {
    const r = quietHours(at('2027-01-01T05:00:00Z'), LA, '21:00', '08:00'); // 9 pm on 31 December
    expect(r.allowedAt.toISOString()).toBe('2027-01-01T16:00:00.000Z');
  });
  it('treats missing, equal or malformed times as no quiet hours', () => {
    expect(quietHours(at('2026-12-20T10:00:00Z'), LA, null, '09:00').quiet).toBe(false);
    expect(quietHours(at('2026-12-20T10:00:00Z'), LA, '09:00', '09:00').quiet).toBe(false);
    expect(quietHours(at('2026-12-20T10:00:00Z'), LA, 'late', '25:00').quiet).toBe(false);
    expect(quietHours(at('2026-12-20T10:00:00Z'), LA, '19:00:00', '09:00:00').quiet).toBe(true); // database time format
  });
});

describe('replies to a text', () => {
  it('treats every stop word as an opt-out, in any case', () => {
    for (const word of ['STOP', 'stop', ' Stop. ', 'QUIT', 'END', 'REVOKE', 'OPT OUT', 'opt  out', 'CANCEL', 'UNSUBSCRIBE', 'stopall']) expect(classifyInbound(word).kind, word).toBe('stop');
  });
  it('treats a short message that starts with a stop word as an opt-out', () => {
    expect(classifyInbound('stop texting me').kind).toBe('stop');
    expect(classifyInbound('STOP please').keyword).toBe('STOP');
  });
  it('sends a sentence that merely contains a stop word to staff', () => {
    expect(classifyInbound('I will stop by tomorrow to drop off papers').kind).toBe('message');
    expect(classifyInbound('please stop').kind).toBe('message');
    expect(classifyInbound('Stopping by at noon').kind).toBe('message');
    expect(classifyInbound('The end of the month works').kind).toBe('message');
  });
  it('recognises START, HELP, 1 and 2', () => {
    expect(classifyInbound('start').kind).toBe('start');
    expect(classifyInbound('UNSTOP').kind).toBe('start');
    expect(classifyInbound('Help').kind).toBe('help');
    expect(classifyInbound('1').kind).toBe('confirm');
    expect(classifyInbound('2').kind).toBe('change');
    expect(classifyInbound('yes I can come').kind).toBe('message');
    expect(classifyInbound('').kind).toBe('message');
  });
  it('counts ten working days for the honor-by date', () => {
    expect(businessDaysAfter(at('2026-12-15T12:00:00Z'), 10).toISOString().slice(0, 10)).toBe('2026-12-29');
    expect(businessDaysAfter(at('2026-12-18T12:00:00Z'), 1).toISOString().slice(0, 10)).toBe('2026-12-21'); // Friday to Monday
  });
});

describe('frequency cap', () => {
  const caps = { perDay: 1, perWeek: 3 };
  it('allows the first text of the day', () => expect(frequencyCheck(0, 2, caps).allowed).toBe(true));
  it('blocks the second text in 24 hours with a plain reason', () => {
    const r = frequencyCheck(1, 1, caps);
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain('limit is 1 a day');
  });
  it('blocks the fourth text in 7 days', () => {
    const r = frequencyCheck(0, 3, caps);
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain('3 a week');
  });
  it('has no limit when the agency sets none', () => expect(frequencyCheck(40, 90, { perDay: null, perWeek: null }).allowed).toBe(true));
  it('a limit of zero stops every text', () => expect(frequencyCheck(0, 0, { perDay: 0, perWeek: null }).allowed).toBe(false));
});

describe('templates', () => {
  const data = { person: { first_name: 'ZZTEST Alma', preferred_name: '' }, agency: { name: 'Harbor Care', phone: '(805) 555-0100' }, me: { first_name: 'Avery' } };
  it('fills merge fields', () => {
    expect(renderTemplate('Hi {{person.first_name}}, call {{agency.name}} at {{agency.phone}}.', data)).toEqual({ text: 'Hi ZZTEST Alma, call Harbor Care at (805) 555-0100.', missing: [] });
  });
  it('uses the fallback after the bar when a value is empty', () => {
    expect(renderTemplate('Hi {{person.preferred_name|there}}!', data).text).toBe('Hi there!');
    expect(renderTemplate('Hola {{person.preferred_name|}}, gracias.', data).text).toBe('Hola, gracias.');
  });
  it('lists fields with no value and no fallback', () => {
    const r = renderTemplate('{{person.last_name}} {{link.secure}} {{ Person.Last_Name }}', data);
    expect(r.missing).toEqual(['person.last_name', 'link.secure', 'Person.Last_Name'].map((s) => s).filter((v, i, a) => a.indexOf(v) === i));
  });
  it('leaves text that is not a merge field alone', () => expect(renderTemplate('Cost is {5} and {{not a field}}', data).text).toBe('Cost is {5} and {{not a field}}'));

  const family = [
    { id: 'en', language: 'english', variant_of_id: null }, { id: 'es', language: 'spanish', variant_of_id: 'en', approved: true },
    { id: 'vi', language: 'vietnamese', variant_of_id: 'en', active: false }, { id: 'other', language: 'english', variant_of_id: null },
  ];
  it('picks the version in the person’s language, whichever version staff chose', () => {
    expect(pickVariant(family, 'en', 'spanish')).toEqual({ template: family[1], usedFallback: false });
    expect(pickVariant(family, 'es', 'english').template?.id).toBe('en');
  });
  it('falls back to the default language and says so', () => {
    expect(pickVariant(family, 'en', 'mixteco')).toEqual({ template: family[0], usedFallback: true });
    expect(pickVariant(family, 'en', 'vietnamese').template?.id).toBe('en'); // the Vietnamese version is switched off
    expect(pickVariant(family, 'en', 'vietnamese').usedFallback).toBe(true);
  });
  it('falls back to the agency’s own default language before English', () => {
    expect(pickVariant(family, 'en', 'mixteco', 'spanish').template?.id).toBe('es');
  });
  it('uses the default language when the person has none on file', () => expect(pickVariant(family, 'es', null)).toEqual({ template: family[0], usedFallback: false }));
  it('sends the original when the translation is not approved', () => {
    for (const approved of [false, null]) expect(pickVariant([family[0]!, { ...family[1]!, approved }], 'en', 'spanish')).toEqual({ template: family[0], usedFallback: true });
  });
  it('returns nothing for a template that no longer exists', () => expect(pickVariant(family, 'gone', 'english').template).toBeNull());
});

describe('wording that leaves the secure inbox', () => {
  const o = { agencyName: 'Harbor Care' };
  it('puts the agency name first and the opt-out last in every text', () => {
    expect(composeOutside('sms', 'operational', 'Your ride is confirmed', o).body).toBe('Harbor Care: Your ride is confirmed. Reply STOP to opt out.');
    expect(composeOutside('sms', 'operational', 'Harbor Care here. Reply STOP to opt out.', o).body).toBe('Harbor Care here. Reply STOP to opt out.');
  });
  it('never carries staff wording for secure-message prompts or sensitive messages', () => {
    expect(composeOutside('sms', 'secure_prompt', 'Your lab results show high glucose', o).body).toBe('Harbor Care: You have a new secure message. Reply STOP to opt out.');
    expect(composeOutside('sms', 'sensitive', 'About your HIV appointment', o).body).toBe('Harbor Care: Please call us. Reply STOP to opt out.');
    const email = composeOutside('email', 'secure_prompt', 'Your lab results show high glucose', { ...o, subject: 'Lab results', unsubscribeUrl: 'https://example.test/u/1' });
    expect(email.subject).toBe('New message from Harbor Care');
    expect(email.body).not.toContain('glucose');
    expect(email.body).toContain('https://example.test/u/1');
  });
  it('adds an opt-out footer to an announcement, and none to a message about somebody’s care', () => {
    expect(composeOutside('email', 'operational', 'Hello', { ...o, subject: null }).body).not.toMatch(/stop getting email/); expect(composeOutside('email', 'operational', 'Hello', { ...o, subject: null, unsubscribeUrl: 'https://example.test/u' }).body).toMatch(/stop getting email/);
    expect(composeOutside('email', 'operational', 'Hello', { ...o, subject: null }).subject).toBe('A message from Harbor Care');
  });
  it('spots details that belong in the secure inbox', () => {
    expect(detectDetails('SSN 123-45-6789')).toEqual(['a Social Security number']);
    expect(detectDetails('Medi-Cal 91234567A')).toEqual(['a Medi-Cal ID']);
    expect(detectDetails('DOB 4/12/1961')).toEqual(['a date of birth']);
    expect(detectDetails('Your ride comes at 3 pm')).toEqual([]);
  });
  it('counts text parts the way carriers bill them', () => {
    expect(smsSegments('a'.repeat(160))).toMatchObject({ segments: 1, encoding: 'standard' });
    expect(smsSegments('a'.repeat(161))).toMatchObject({ segments: 2 });
    expect(smsSegments('Hola, llámenos mañana')).toMatchObject({ encoding: 'wide', segments: 1 });
    expect(smsSegments('ñ'.repeat(71))).toMatchObject({ encoding: 'standard', segments: 1 }); // ñ is in the standard set
    expect(smsSegments('á'.repeat(71))).toMatchObject({ encoding: 'wide', segments: 2 });
  });
});

describe('the sending decision', () => {
  const noon = at('2026-12-20T20:00:00Z'); // noon Pacific
  const night = at('2026-12-20T04:27:00Z'); // 8:27 pm Pacific
  const base = (over: Partial<SendInput> = {}, recipient: Partial<SendInput['recipient']> = {}, agency: Partial<SendInput['agency']> = {}): SendInput => ({
    channel: 'sms', purpose: 'operational', body: 'Your ride is confirmed', outsideBody: 'Harbor Care: Your ride is confirmed. Reply STOP to opt out.', fromApprovedTemplate: true, now: noon,
    agency: { name: 'Harbor Care', timeZone: LA, quietStart: '19:00', quietEnd: '09:00', caps: { perDay: 1, perWeek: 3 }, freeTextAllowed: false, maxSmsLength: 320, requireVerified: true, ...agency },
    recipient: { kind: 'member', address: '+18055550142', permission: true, verified: true, optedOut: false, ...recipient },
    member: { safetyHold: false }, sentLastDay: 0, sentLastWeek: 0, ...over,
  });
  const failed = (d: ReturnType<typeof evaluateSend>) => d.checks.filter((c) => !c.passed).map((c) => c.code);

  it('sends when every rule passes', () => {
    const d = evaluateSend(base());
    expect(d.outcome).toBe('send');
    expect(d.reasons).toEqual([]);
  });
  it('runs every check every time, in a fixed order', () => {
    const d = evaluateSend(base({ now: night, sentLastDay: 1, body: 'SSN 123-45-6789', outsideBody: 'SSN 123-45-6789', fromApprovedTemplate: false }, { permission: false, verified: false, optedOut: true }));
    expect(d.checks.map((c) => c.code)).toEqual([...CHECK_ORDER]);
    expect(failed(d)).toEqual(['permission', 'opt_out', 'ownership', 'wording', 'details', 'agency_name', 'frequency', 'quiet_hours']);
    // What stops it is named; that it would also wait for the morning is not, because it never goes.
    expect(d.reasons).toHaveLength(7); expect(d.reasons.join(' ')).not.toContain('will wait');
    expect(d.outcome).toBe('block');
    expect(d.sendAt).toBeNull();
  });
  it('blocks without permission and says where to change it', () => {
    const d = evaluateSend(base({}, { permission: false }));
    expect(d.outcome).toBe('block');
    expect(d.reasons[0]).toContain('OK to text');
  });
  it('blocks a number that opted out, whoever it belongs to', () => expect(failed(evaluateSend(base({}, { optedOut: true })))).toEqual(['opt_out']));
  it('blocks a number nobody confirmed, unless the agency turned that rule off', () => {
    expect(failed(evaluateSend(base({}, { verified: false })))).toEqual(['ownership']);
    expect(evaluateSend(base({}, { verified: false }, { requireVerified: false })).outcome).toBe('send');
  });
  it('holds during quiet hours until they end', () => {
    const d = evaluateSend(base({ now: night }));
    expect(d.outcome).toBe('hold');
    expect(d.sendAt?.toISOString()).toBe('2026-12-20T17:00:00.000Z');
    expect(d.reasons[0]).toContain('quiet hours');
  });
  it('prefers the person’s own quiet hours and time zone over the agency’s', () => {
    expect(evaluateSend(base({ now: night }, { quietStart: '22:00', quietEnd: '07:00' })).outcome).toBe('send');
    expect(evaluateSend(base({ now: at('2026-12-21T01:30:00Z') }, { timeZone: NY })).outcome).toBe('hold');
  });
  it('lets an urgent message through quiet hours only with a reason', () => {
    expect(evaluateSend(base({ now: night, urgent: { reason: '  ' } })).outcome).toBe('block');
    const d = evaluateSend(base({ now: night, urgent: { reason: 'Ride arrives in 10 minutes' } }));
    expect(d.outcome).toBe('send');
    expect(d.urgentOverride).toBe(true);
  });
  it('urgent does not get past any other rule', () => {
    expect(evaluateSend(base({ now: night, urgent: { reason: 'Ride' } }, { optedOut: true })).outcome).toBe('block');
    expect(evaluateSend(base({ now: night, urgent: { reason: 'Ride' }, sentLastDay: 1 })).outcome).toBe('block');
  });
  it('a block wins over a hold', () => {
    const d = evaluateSend(base({ now: night, sentLastWeek: 3 }));
    expect(failed(d)).toEqual(['frequency', 'quiet_hours']);
    expect(d.outcome).toBe('block');
  });
  it('safety hold: only “Please call us” may leave, and nothing goes to a helper', () => {
    expect(failed(evaluateSend(base({ member: { safetyHold: true } })))).toEqual(['safety_hold']);
    expect(evaluateSend(base({ member: { safetyHold: true }, purpose: 'sensitive', outsideBody: 'Harbor Care: Please call us. Reply STOP to opt out.' })).outcome).toBe('send');
    const helper = { mayReceiveMessages: true, validFrom: null, validUntil: null, revokedOn: null };
    expect(failed(evaluateSend(base({ member: { safetyHold: true }, helper }, { kind: 'helper' })))).toEqual(['safety_hold']);
    expect(evaluateSend(base({ member: { safetyHold: true }, channel: 'secure', body: 'Hello' }, { appAccess: true })).outcome).toBe('send');
  });
  it('helper scope: permission, dates, withdrawal, and never sensitive messages', () => {
    const helper = { mayReceiveMessages: true, validFrom: '2026-01-01', validUntil: '2026-12-31', revokedOn: null };
    expect(evaluateSend(base({ helper }, { kind: 'helper' })).outcome).toBe('send');
    expect(failed(evaluateSend(base({ helper: { ...helper, mayReceiveMessages: false } }, { kind: 'helper' })))).toContain('helper_scope');
    expect(failed(evaluateSend(base({ helper: { ...helper, validUntil: '2026-12-19' } }, { kind: 'helper' })))).toEqual(['helper_scope']);
    expect(failed(evaluateSend(base({ helper: { ...helper, validFrom: '2026-12-21' } }, { kind: 'helper' })))).toEqual(['helper_scope']);
    expect(failed(evaluateSend(base({ helper: { ...helper, revokedOn: '2026-12-01' } }, { kind: 'helper' })))).toEqual(['helper_scope']);
    expect(failed(evaluateSend(base({ helper, purpose: 'sensitive', outsideBody: 'Harbor Care: Please call us. Reply STOP to opt out.' }, { kind: 'helper' })))).toEqual(['helper_scope']);
    // The last day of permission is judged on the person's own calendar, not UTC's.
    expect(evaluateSend(base({ helper: { ...helper, validUntil: '2026-12-20' }, now: at('2026-12-21T02:00:00Z') }, { kind: 'helper' })).outcome).toBe('send');
  });
  it('texts need an approved template unless the agency allows staff to write their own', () => {
    expect(failed(evaluateSend(base({ fromApprovedTemplate: false })))).toEqual(['wording']);
    expect(evaluateSend(base({ fromApprovedTemplate: false }, {}, { freeTextAllowed: true })).outcome).toBe('send');
    expect(evaluateSend(base({ fromApprovedTemplate: false, purpose: 'secure_prompt', outsideBody: 'Harbor Care: You have a new secure message. Reply STOP to opt out.' })).outcome).toBe('send');
  });
  it('every text names the agency and says how to opt out', () => {
    expect(failed(evaluateSend(base({ outsideBody: 'Your ride is confirmed. Reply STOP to opt out.' })))).toEqual(['agency_name']);
    expect(failed(evaluateSend(base({ outsideBody: 'Harbor Care: Your ride is confirmed.' })))).toEqual(['agency_name']);
    expect(failed(evaluateSend(base({}, {}, { name: ' ' })))).toEqual(['agency_name']);
  });
  it('an announcement by email says how to stop email; a message about care needs not', () => {
    expect(failed(evaluateSend(base({ channel: 'email', outsideBody: 'Hello', recipients: 2 }, { address: 'zztest@example.test' })))).toEqual(['agency_name']); expect(failed(evaluateSend(base({ channel: 'email', outsideBody: 'Hello' }, { address: 'zztest@example.test' })))).toEqual([]);
    expect(evaluateSend(base({ channel: 'email', outsideBody: 'Hello\n\nTo stop getting email from us, open https://example.test/u' }, { address: 'zztest@example.test' })).outcome).toBe('send');
  });
  it('details cannot leave by text or email', () => {
    const d = evaluateSend(base({ outsideBody: 'Harbor Care: your SSN 123-45-6789 is on file. Reply STOP to opt out.' }, {}, { freeTextAllowed: true }));
    expect(failed(d)).toEqual(['details']);
    expect(d.reasons[0]).toContain('secure message');
  });
  it('the frequency cap applies to texts, not email', () => {
    expect(failed(evaluateSend(base({ sentLastDay: 1 })))).toEqual(['frequency']);
    expect(evaluateSend(base({ channel: 'email', sentLastDay: 9, outsideBody: 'Hi. To stop getting email from us, reply.' }, { address: 'zztest@example.test' })).outcome).toBe('send');
  });
  it('only operational notices go to several people at once', () => {
    expect(failed(evaluateSend(base({ recipients: 40, purpose: 'action_prompt' })))).toEqual(['audience']);
    expect(evaluateSend(base({ recipients: 40 })).outcome).toBe('send');
  });
  it('blocks a text that is too long or empty, or has nowhere to go', () => {
    expect(failed(evaluateSend(base({ outsideBody: `Harbor Care: ${'x'.repeat(320)} Reply STOP to opt out.` })))).toEqual(['length']);
    expect(failed(evaluateSend(base({}, { address: null })))).toEqual(['address']);
  });
  it('secure messages skip the outside rules but need member app access', () => {
    expect(evaluateSend(base({ channel: 'secure', now: night, sentLastDay: 5, body: 'Your lab results are in' }, { permission: false, verified: false, optedOut: true, appAccess: true })).outcome).toBe('send');
    expect(failed(evaluateSend(base({ channel: 'secure', body: 'Hello' }, { appAccess: false })))).toEqual(['address']);
    expect(failed(evaluateSend(base({ channel: 'secure', body: 'Hello' }, { kind: 'contact', appAccess: true })))).toEqual(['address']);
  });
  it('internal notes are never stopped by outside rules', () => {
    expect(evaluateSend(base({ channel: 'note', now: night, body: 'Called twice, no answer', member: { safetyHold: true } }, { permission: false, optedOut: true })).outcome).toBe('send');
    expect(evaluateSend(base({ channel: 'note', body: '  ' })).outcome).toBe('block');
  });
});

describe('response targets', () => {
  const waitingSince = at('2026-12-20T18:00:00Z');
  const dueAt = firstResponseDue(waitingSince, 60)!;
  it('sets the due time from the team inbox’s target', () => {
    expect(dueAt.toISOString()).toBe('2026-12-20T19:00:00.000Z');
    expect(firstResponseDue(waitingSince, null)).toBeNull();
    expect(firstResponseDue(null, 60)).toBeNull();
  });
  it('moves from waiting to warning to overdue', () => {
    expect(slaState({ waitingSince, dueAt, respondedAt: null }, at('2026-12-20T18:10:00Z'))).toMatchObject({ state: 'waiting', minutesLeft: 50 });
    expect(slaState({ waitingSince, dueAt, respondedAt: null }, at('2026-12-20T18:45:00Z'))).toMatchObject({ state: 'warning', minutesLeft: 15 });
    expect(slaState({ waitingSince, dueAt, respondedAt: null }, at('2026-12-20T19:00:00Z')).state).toBe('breached');
    expect(slaState({ waitingSince, dueAt, respondedAt: null }, at('2026-12-20T19:30:00Z'))).toMatchObject({ state: 'breached', minutesLeft: -30 });
  });
  it('warns at least five minutes ahead on short targets', () => {
    const due = firstResponseDue(waitingSince, 10)!;
    expect(slaState({ waitingSince, dueAt: due, respondedAt: null }, at('2026-12-20T18:04:00Z')).state).toBe('waiting');
    expect(slaState({ waitingSince, dueAt: due, respondedAt: null }, at('2026-12-20T18:05:00Z')).state).toBe('warning');
  });
  it('records whether the reply was on time', () => {
    expect(slaState({ waitingSince: null, dueAt, respondedAt: at('2026-12-20T18:59:00Z') }, at('2026-12-21T00:00:00Z')).state).toBe('met');
    expect(slaState({ waitingSince: null, dueAt, respondedAt: at('2026-12-20T19:01:00Z') }, at('2026-12-21T00:00:00Z')).state).toBe('met_late');
  });
  it('has no state without a target, when nobody is waiting, or when closed', () => {
    expect(slaState({ waitingSince, dueAt: null, respondedAt: null }, at('2026-12-21T00:00:00Z')).state).toBe('none');
    expect(slaState({ waitingSince: null, dueAt, respondedAt: null }, at('2026-12-21T00:00:00Z')).state).toBe('none');
    expect(slaState({ waitingSince, dueAt, respondedAt: null, closed: true }, at('2026-12-21T00:00:00Z')).state).toBe('none');
  });
});

describe('assignment', () => {
  const rule = (id: string, position: number, when: object, then: object, active = true) => ({ id, name: id, active, position, when, then });
  const rules = [
    rule('billing', 2, { keywords: ['bill', 'invoice'] }, { assign: 'queue', queueId: 'q-billing' }),
    rule('spanish', 1, { languages: ['spanish'], channels: ['sms'] }, { assign: 'user', userId: 'u-rosa' }),
    rule('care-manager', 3, { hasMember: true }, { assign: 'care_manager' }),
    rule('off', 0, {}, { assign: 'user', userId: 'u-nobody' }, false),
    rule('unmatched', 4, { unmatched: true }, { assign: 'queue', queueId: 'q-front-desk' }),
  ];
  const facts = { channel: 'sms', body: 'Hello', hasMember: true, careManagerId: 'u-cm', language: 'english' };
  it('uses the first active rule in order whose conditions all match', () => {
    expect(matchAssignRule(rules, { ...facts, language: 'spanish', body: 'my bill' })?.id).toBe('spanish');
    expect(matchAssignRule(rules, { ...facts, body: 'Question about my BILL' })?.id).toBe('billing');
    expect(matchAssignRule(rules, facts)?.id).toBe('care-manager');
  });
  it('skips the care-manager rule when the member has none', () => expect(matchAssignRule(rules, { ...facts, careManagerId: null })).toBeNull());
  it('sends unmatched numbers to the front desk', () => expect(matchAssignRule(rules, { ...facts, hasMember: false, careManagerId: null })?.id).toBe('unmatched'));
  it('knows when someone is away', () => {
    const now = at('2026-12-20T12:00:00Z');
    expect(isAway({ from: '2026-12-19T00:00:00Z', until: '2026-12-22T00:00:00Z' }, now)).toBe(true);
    expect(isAway({ from: '2026-12-21T00:00:00Z', until: null }, now)).toBe(false);
    expect(isAway({ from: null, until: '2026-12-19T00:00:00Z' }, now)).toBe(false);
    expect(isAway({ from: null, until: null }, now)).toBe(false);
    expect(isAway(null, now)).toBe(false);
  });
  it('backs off retries: 30 seconds doubling, capped at an hour', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(retryDelayMs(20)).toBe(3_600_000);
  });
  it('reads mentions', () => expect(mentionIds('Hi @[Avery Admin](u_1) and @[Lee](u-2) and @[Avery Admin](u_1)')).toEqual(['u_1', 'u-2']));
});

describe('details that must not leave the secure inbox', () => {
  it('are found in Spanish as in English (COMM-113)', async () => {
    const { detectDetails } = await import('../../src/modules/messaging/rules.js');
    expect(detectDetails('Su diagnóstico y sus medicamentos están listos')).toEqual(['a diagnosis or medication']);
    expect(detectDetails('Fecha de nacimiento: 02/03/1980')).toEqual(['a date of birth']);
    expect(detectDetails('Por favor llámenos para su cita del martes')).toEqual([]);
  });
});
