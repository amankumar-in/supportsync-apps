// A fixed copy of a finished record: when a care plan version is approved, a note or assessment is signed, a referral goes out, a case closes or a
// required report is approved, a PDF of exactly that version is filed once in the member's Documents, with who signed and when. It is locked. A later
// amendment or version makes a new file and marks the earlier one as replaced. One list (KINDS) and one job for all of them: a module that finishes a new
// kind of record adds an entry here. Precedent: Epic and Athena keep a PDF of each signed document version in the chart.
import { query } from '../../db/client.js';
import { phoneText } from '../../lib/words.js';
import { agencyDay } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { agencyPicklists, getRecord, onRecordEvent } from '../../platform/engine.js';
import { systemCtx } from '../workflow/store.js';
import { createDocumentFromBuffer } from './files.js';
import { documentToPdf, plainBlocks } from './doc-pdf.js';
import { textToPdf } from './pdf.js';
const line = (label, value) => { const v = typeof value === 'string' ? value.trim() : value; return v === null || v === undefined || v === '' ? '' : `${label}: ${String(v)}`; };
/** A part the record must have: when it is empty the copy says so, so that a reader never takes a gap for an answer. */
const must = (label, value) => line(label, value) || `${label}: Not recorded`;
const block = (title, value) => { const v = typeof value === 'string' ? value.trim() : ''; return v ? `## ${title}\n${v}\n` : ''; };
const join = (...parts) => parts.filter(Boolean).join('\n');
const day = (v) => (v ? new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const clock = (v) => { const [h, m] = String(v ?? '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` : ''; };
const at = (ctx, v) => (v ? `${new Date(v).toLocaleString('en-US', { timeZone: ctx.agency.timezone, month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}` : '');
const signed = (ctx, what, name, credentials, when, more) => (when ? `- ${what}: ${String(name)}${credentials ? `, ${String(credentials)}` : ''}, ${at(ctx, when)}${more ? `. ${more}` : ''}` : '');
async function labels(ctx) { const lists = new Map((await agencyPicklists(ctx.agency.id)).map((p) => [p.key, p.options])); return (list, v) => (Array.isArray(v) ? v : [v]).filter((x) => x !== null && x !== undefined && x !== '').map((x) => lists.get(list)?.find((o) => o.value === x)?.label ?? String(x)).join(', '); }
async function who(ctx, memberId) { const m = await getRecord(ctx, 'member', memberId, { system: true }); return join(line('Member', `${m.first_name} ${m.last_name}`), line('Date of birth', day(m.date_of_birth)), line('Medi-Cal ID', m.medi_cal_id ?? m.cin), line('Member number', m.number)); }
const names = async (ids) => new Map((await query(`select id, name from "user" where id = any($1::text[])`, [ids.filter(Boolean)])).map((u) => [u.id, u.name]));
export const KINDS = {
    care_plan: {
        label: 'Care plan', find: `select id::text, 'v' || version || case when member_signed_at is null then '' else ':signed' end as version from o_care_plan where agency_id = $1 and deleted_at is null and approved_at is not null`,
        make: async (ctx, id) => {
            const p = await getRecord(ctx, 'care_plan', id, { system: true });
            const L = await labels(ctx);
            const snap = p.snapshot;
            const s = snap?.plan ?? p;
            const goals = snap?.goals ?? await query(`select *, coalesce(lineage_id, id::text) as lineage_id from o_care_plan_goal where care_plan_id = $1 and deleted_at is null order by position nulls last, created_at`, [id]);
            const actions = snap?.interventions ?? await query(`select i.*, coalesce(g.lineage_id, g.id::text) as goal_lineage_id from o_care_plan_intervention i join o_care_plan_goal g on g.id = i.goal_id where i.care_plan_id = $1 and i.deleted_at is null order by i.position nulls last, i.created_at`, [id]);
            const staff = await names([...actions.map((a) => a.responsible_user_id), p.submitted_by ?? p.author_id]);
            const team = await query(`select name, role, organization_name, phone from o_care_team_member where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(active, true) order by kind, name`, [ctx.agency.id, p.member_id]);
            const m = await getRecord(ctx, 'member', String(p.member_id), { system: true });
            const [e] = await query(`select pr.name as program, y.name as payer, u.name as lead from o_episode e left join o_program pr on pr.id = e.program_id left join o_payer y on y.id = e.payer_id left join "user" u on u.id = e.care_manager_id where e.id = $1 and e.agency_id = $2`, [p.episode_id, ctx.agency.id]);
            const allergies = await query(`select allergen, no_known_allergies from o_allergy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' order by allergen`, [ctx.agency.id, p.member_id]);
            const list = allergies.filter((a) => !a.no_known_allergies).map((a) => a.allergen);
            // The form of the words was kept with the approval; an older version has only the words.
            const kept = snap?.words ?? {};
            const ids = snap ? await query(`select 'goal' as kind, id::text, coalesce(lineage_id, id::text) as lineage from o_care_plan_goal where care_plan_id = $1 union all select 'action', id::text, coalesce(lineage_id, id::text) from o_care_plan_intervention where care_plan_id = $1`, [id]) : [];
            const idOf = (kind, r) => ids.find((x) => x.kind === kind && x.lineage === String(r.lineage_id))?.id ?? r.id;
            const words = (object, rid, field, text) => kept[`${object}:${String(rid)}:${field}`] ?? plainBlocks(text);
            const blocks = [];
            const part = (title, field, o = {}) => { const text = String(s[field] ?? '').trim(); if (text || o.must)
                blocks.push({ kind: 'heading', text: title }, text ? { kind: 'words', blocks: words('care_plan', id, field, text), large: o.large } : { kind: 'about', text: 'Not recorded' }); };
            part('In my own words', 'member_words', { must: true, large: true });
            part('Summary', 'summary');
            part('Preferences', 'preferences');
            part('Culture, language and beliefs', 'culture');
            part('Strengths', 'strengths');
            part('Barriers', 'barriers');
            goals.forEach((g, i) => {
                const gid = idOf('goal', g);
                blocks.push({ kind: 'heading', text: `Goal ${i + 1}. ${g.goal}` }, { kind: 'about', text: [L('care_domain', g.domain), g.target_date ? `Target ${day(g.target_date)}` : 'No target date', L('goal_status', g.status), ...(Number(g.progress_pct) > 0 ? [`${Math.round(Number(g.progress_pct))}%`] : [])].filter(Boolean).join('. ') });
                if (g.member_words)
                    blocks.push({ kind: 'words', blocks: plainBlocks(`“${g.member_words}”`), lead: 'In the member’s words:' });
                if (g.problem)
                    blocks.push({ kind: 'words', blocks: words('care_plan_goal', gid, 'problem', g.problem) });
                for (const [title, field] of [['Measure.', 'measurable'], ['Specific.', 'specific'], ['Achievable.', 'achievable'], ['Relevant.', 'relevant'], ['Time-bound.', 'time_bound'], ['Strengths.', 'strengths'], ['Barriers.', 'barriers']])
                    if (g[field])
                        blocks.push({ kind: 'words', blocks: plainBlocks(g[field]), lead: title });
                for (const b of (g.barrier_plans ?? []))
                    if (b?.barrier)
                        blocks.push({ kind: 'words', blocks: plainBlocks(`${b.barrier}${b.plan ? `. What is done about it: ${b.plan}` : ''}`), lead: 'Barrier.' });
                (g.objectives ?? []).forEach((o, n) => { if (o?.text)
                    blocks.push({ kind: 'words', blocks: words('care_plan_goal', gid, `objectives.${n}`, o.text), lead: 'Objective.' }, { kind: 'about', text: [o.target_date ? `By ${day(o.target_date)}` : 'No date', o.baseline && `Baseline ${o.baseline}`, o.target && `Target ${o.target}`, o.measure && `Measure ${o.measure}`].filter(Boolean).join('. ') }); });
                const mine = actions.filter((a) => a.goal_lineage_id === g.lineage_id && a.status !== 'cancelled');
                if (mine.length)
                    blocks.push({ kind: 'table', head: ['Action', 'Who', 'By', 'Status'], share: [46, 22, 18, 14], rows: mine.map((a) => [String(a.description), a.responsible_type === 'staff' ? staff.get(a.responsible_user_id) ?? 'Staff' : a.responsible_name || L('responsible_type', a.responsible_type), [a.due_date ? day(a.due_date) : null, a.frequency, a.duration].filter(Boolean).join(', ') || 'No date', L('intervention_status', a.status)]) });
                else
                    blocks.push({ kind: 'about', text: 'No actions for this goal' });
            });
            part('Ready to leave the program when', 'graduation');
            const covered = [...new Set(goals.map((g) => L('care_domain', g.domain)))];
            const noNeed = Object.entries((s.domains ?? {})).filter(([, v]) => v === 'no_need').map(([d]) => L('care_domain', d));
            blocks.push({ kind: 'heading', text: 'Care domains reviewed' }, { kind: 'words', blocks: plainBlocks([covered.length ? `Goals were set for: ${covered.join(', ')}.` : 'No goals were set.', noNeed.length ? `No need was identified for: ${noNeed.join(', ')}.` : ''].join('\n')) });
            if (team.length)
                blocks.push({ kind: 'heading', text: 'Care team' }, { kind: 'table', head: ['Name', 'Role', 'Organization', 'Phone'], share: [28, 28, 26, 18], rows: team.map((t) => [String(t.name), L('care_team_role', t.role), String(t.organization_name ?? ''), phoneText(t.phone) ?? '']) });
            const known = s.member_participated !== null && s.member_participated !== undefined;
            blocks.push({ kind: 'heading', text: 'Participation' }, { kind: 'words', blocks: plainBlocks(!known ? 'Not recorded' : s.member_participated ? `The member took part${s.participation_method ? ` (${L('participation_method', s.participation_method).toLowerCase()})` : ''}${s.participation_date ? ` on ${day(s.participation_date)}` : ''}${s.participants ? `, with ${s.participants}` : ''}.` : 'The member did not take part.') });
            const author = staff.get(String(p.submitted_by ?? p.author_id)) ?? '';
            blocks.push({ kind: 'heading', text: 'Signatures' }, { kind: 'signatures', people: [
                    p.member_signed_at ? { name: String(p.member_signer_name), role: p.member_signer_relationship ? `For the member (${L('relationship', p.member_signer_relationship).toLowerCase()})` : 'Member', lines: [`Signed ${at(ctx, p.member_signed_at)}`, L('consent_method', p.member_signature_method)].filter(Boolean), signed: true } : { name: `${m.first_name} ${m.last_name}`, role: 'Member', lines: [p.member_declined_signature ? `${L('signature_decline_reason', p.member_decline_reason ?? 'declined')}${p.member_signature_note ? `: ${p.member_signature_note}` : ''}` : 'Not signed'], signed: false },
                    { name: author, role: 'Prepared by', lines: [p.submitted_at ? `Submitted ${at(ctx, p.submitted_at)}` : 'Submission not recorded'], signed: Boolean(p.submitted_at) }, { name: `${p.approver_name ?? ''}${p.approver_credentials ? `, ${p.approver_credentials}` : ''}`, role: 'Approved by', lines: [`Approved ${at(ctx, p.approved_at)}`], signed: true },
                ] });
            return { title: `Care plan for ${m.first_name} ${m.last_name}`, name: `Care plan ${p.number} version ${p.version}`, category: 'clinical', member_id: String(p.member_id), day: agencyDay(ctx, p.approved_at), sensitive: false, footer: `care plan ${p.number}, version ${p.version}`,
                document: { about: e?.program ?? null, blocks, facts: [['Date of birth', day(m.date_of_birth) || 'Not recorded'], ['Medi-Cal ID (CIN)', m.cin ?? 'Not recorded'], ['Health plan', e?.payer], ['Allergies', list.length ? list.join(', ') : allergies.length ? 'No known allergies' : 'Not recorded'], ['Lead care manager', e?.lead], ['Plan start', day(s.start_date) || 'Not recorded'], ['Next review', day(p.review_due) || 'Not recorded'], ['Care plan', `${p.number}, version ${p.version}`], ['Member number', m.number ?? null]] } };
        },
    },
    note: {
        label: 'Note', find: `select id::text, status || ':' || jsonb_array_length(case when jsonb_typeof(amendments) = 'array' then amendments else '[]'::jsonb end) as version from o_note where agency_id = $1 and deleted_at is null and signed_at is not null and status in ('signed', 'amended', 'superseded', 'entered_in_error')`,
        make: async (ctx, id) => {
            const n = await getRecord(ctx, 'note', id, { system: true });
            const L = await labels(ctx);
            const N = (n._labels ?? {});
            const links = (n.goal_links ?? []);
            const goals = links.length ? await query(`select id::text, goal from o_care_plan_goal where id = any($1::uuid[])`, [links.map((l) => l.goal_id)]) : [];
            return { title: `${L('note_type', n.type)}, ${day(n.service_date)}`, name: `Note ${n.number} ${String(n.service_date).slice(0, 10)}`, category: 'clinical', member_id: n.member_id, day: String(n.service_date).slice(0, 10), sensitive: n.sensitive === true, footer: `Note ${n.number}`, body: join(n.status === 'entered_in_error' ? `**Entered in error. ${n.error_reason ?? ''}**` : n.status === 'superseded' ? '**Replaced by a corrected note.**' : '', n.member_id ? await who(ctx, String(n.member_id)) : '', line('Note', n.number), line('Date of service', day(n.service_date)), must('Time', [n.start_time, n.end_time].filter(Boolean).map(clock).join(' to ')), must('Minutes', n.duration_minutes || null), line('Contact method', L('contact_method', n.contact_method)), line('Place of service', L('place_of_service', n.place_of_service)), line('Program', N.program_id), line('Participants', n.participants), line('ECM core services', L('ecm_core_service', n.core_services)), '', block('Group section', n.shared_section), block('Narrative', n.narrative), block('Member response', n.member_response), block('Plan', n.plan), goals.length > 0 && join('## Care plan goals', ...links.map((l) => `- ${goals.find((g) => g.id === l.goal_id)?.goal ?? 'Care plan goal'}${l.progress_pct != null ? `, ${l.progress_pct}%` : ''}${l.progress_note ? `. ${l.progress_note}` : ''}`), ''), ...(n.amendments ?? []).map((a) => join(`## ${a.kind === 'addendum' ? 'Addendum' : 'Amendment'}`, a.text, line('Reason', a.reason), `- ${a.by_name}${a.credentials ? `, ${a.credentials}` : ''}, ${at(ctx, a.at)}`, '')), '## Signatures', signed(ctx, 'Signed by', n.signer_name, n.signature_credentials, n.signed_at), signed(ctx, 'Co-signed by', n.cosigner_name, n.cosigner_credentials, n.cosigned_at), n.late_entry ? `- Late entry. ${n.late_entry_reason ?? ''}` : '') };
        },
    },
    form_response: {
        label: 'Completed form', find: `select id::text, status || ':' || jsonb_array_length(case when jsonb_typeof(amendments) = 'array' then amendments else '[]'::jsonb end) as version from o_form_response where agency_id = $1 and deleted_at is null and signed_at is not null and status in ('signed', 'amended') and practice_mode is not true`,
        make: async (ctx, id) => {
            const r = await getRecord(ctx, 'form_response', id, { system: true });
            const [v] = await query(`select definition from o_form_version where id = $1`, [r.form_version_id]);
            const def = v?.definition ?? (await query(`select definition from o_form_version where agency_id = $1 and form_id = $2 and version = $3`, [ctx.agency.id, r.form_id, r.version]))[0]?.definition;
            if (!def)
                return null;
            const { displayValue, evaluateForm, tr, isInput, isEmpty, unansweredWords } = await import('../clinical/forms-eval.js');
            const { formContext } = await import('../clinical/common.js');
            const a = (r.answers ?? {});
            let hidden = r.sensitive === true;
            // A question that was on the form and has no answer is printed as such; one that the answers kept hidden was never asked.
            const facts = (await formContext({ ...ctx, can: () => true }, String(r.member_id), r.episode_id)).facts;
            const asked = evaluateForm(def, a, { ctx: facts, today: String(r.administered_on ?? '').slice(0, 10) }).visible;
            const why = new Map((r.unanswered ?? []).map((u) => [u.field, u]));
            const parts = def.pages.map((p) => join(p.title ? `# ${tr(p.title, 'en')}` : '', ...p.sections.map((s) => {
                const lines = s.fields.filter((f) => isInput(f) || ['score', 'calculated'].includes(f.type))
                    .filter((f) => !isEmpty(a[f.key]) || (isInput(f) && asked[f.key])).map((f) => { if (f.sensitive)
                    hidden = true; return `**${tr(f.label, 'en')}**\n${isEmpty(a[f.key]) ? unansweredWords(why.get(f.key)) : f.type === 'signature' ? 'Signed on the form' : f.type === 'date' ? day(a[f.key]) : f.type === 'time' ? clock(a[f.key]) : displayValue(f, a[f.key], 'en')}`; });
                return lines.length ? join(s.title && tr(s.title, 'en') !== tr(p.title ?? '', 'en') ? `## ${tr(s.title, 'en')}` : '', ...lines, '') : '';
            }), ''));
            return { title: String(r.form_name ?? 'Completed form'), name: `${String(r.form_name ?? 'Form')} ${r.number}`, category: 'clinical', member_id: String(r.member_id), day: String(r.administered_on ?? '').slice(0, 10) || null, sensitive: hidden, footer: `${r.number}, form version ${r.version}`, body: join(await who(ctx, String(r.member_id)), line('Form', r.number), line('Date', day(r.administered_on)), '', ...parts, ...Object.values((r.scores ?? {})).filter((x) => x?.value !== null && x?.value !== undefined && (x.answered ?? 1) > 0).map((x) => line(String(x.label || 'Score'), [`${x.value}${x.max ? ` of ${x.max}` : ''}`, x.band].filter(Boolean).join(', '))), line('Result', r.stop_reason), ...(r.amendments ?? []).map((x) => join('## Amendment', x.text ?? '', line('Reason', x.reason), `- ${x.by_name ?? x.by ?? ''}, ${at(ctx, x.at)}`)), '## Signatures', signed(ctx, 'Signed by', r.signer_name, r.signer_credentials, r.signed_at), r.reviewed_at ? `- Reviewed by ${(await names([r.reviewed_by])).get(String(r.reviewed_by)) ?? 'a supervisor'}, ${at(ctx, r.reviewed_at)}` : '') };
        },
    },
    referral_out: {
        label: 'Outgoing referral', find: `select id::text, 'sent:' || sent_on::text as version from o_referral_out where agency_id = $1 and deleted_at is null and sent_on is not null`,
        make: async (ctx, id) => {
            const r = await getRecord(ctx, 'referral_out', id, { system: true });
            const L = await labels(ctx);
            const N = (r._labels ?? {});
            const s = (await names([r.sent_by])).get(String(r.sent_by));
            return { title: `Referral ${r.number}`, name: `Referral ${r.number}`, category: 'referral', member_id: String(r.member_id), day: String(r.sent_on).slice(0, 10), sensitive: false, footer: `Referral ${r.number}`, body: join(await who(ctx, String(r.member_id)), line('Referral', r.number), line('Service', L('referral_out_service', r.service)), line('Details', r.service_detail), must('Priority', L('priority', r.priority)), must('Sent to', N.organization_id ?? r.organization_name), must('Contact', [N.contact_id ?? r.contact_name, phoneText(r.contact_phone)].filter(Boolean).join(', ')), '', block('Reason for referral', r.reason || 'Not recorded'), block('What was sent', typeof r.what_was_sent === 'string' ? r.what_was_sent : ''), '## Sent', `- ${s ? `${s}, ` : ''}${day(r.sent_on)}${r.route ? `, ${L('referral_out_route', r.route)}` : ''}`) };
        },
    },
    case_closing: {
        label: 'Closing summary', find: `select id::text, 'closed' as version from case_closing where agency_id = $1 and status = 'closed'`,
        make: async (ctx, id) => {
            const [c] = await query(`select * from case_closing where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
            if (!c)
                return null;
            const e = await getRecord(ctx, 'episode', String(c.episode_id), { system: true });
            const L = await labels(ctx);
            const goals = await query(`select g.goal, g.status from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id where p.episode_id = $1 and p.deleted_at is null and p.status = 'active' and g.deleted_at is null order by g.position nulls last`, [c.episode_id]);
            const { reasonByCode } = await import('../casework/closing-reasons.js');
            const reason = reasonByCode(c.dhcs_reason)?.label;
            return { title: `Closing summary, case ${e.number}`, name: `Closing summary ${e.number}`, category: 'clinical', member_id: String(c.member_id), day: String(c.end_date ?? '').slice(0, 10) || null, sensitive: false, footer: `Case ${e.number}`, body: join(await who(ctx, String(c.member_id)), line('Case', e.number), line('Enrolled', day(e.enrolled_on)), line('Services ended', day(c.end_date instanceof Date ? c.end_date.toISOString() : c.end_date)), must('Reason', reason ?? null), line('Explanation', c.dhcs_detail), '', block('Handoff notes', c.handoff_note), line('Receiving service', c.receiving_service), line('Level of care', c.level_of_care), goals.length > 0 && join('## Goals', ...goals.map((g) => `- ${g.goal} (${L('goal_status', g.status)})`), ''), c.discussed ? `The closing was discussed with the member${c.discussed_on ? ` on ${day(c.discussed_on instanceof Date ? c.discussed_on.toISOString() : c.discussed_on)}` : ''}.` : must('Not discussed with the member', c.no_discussion_reason), '## Signatures', signed(ctx, 'Decided by', c.decided_by_name, null, c.decided_at), signed(ctx, 'Approved by', c.reviewed_by_name, null, c.reviewed_by_name ? c.reviewed_at : null), signed(ctx, 'Closed by', c.closed_by_name, null, c.closed_at)) };
        },
    },
    required_report: {
        label: 'Required report', find: `select id::text, 'approved:' || extract(epoch from decided_at)::bigint as version from required_report_period where agency_id = $1 and status in ('approved', 'sent') and decided_at is not null`,
        make: async (ctx, id) => {
            const { countsOf, fillTokens, openPeriod, periodName } = await import('../reports/required.js');
            const { FIGURES } = await import('../reports/required-figures.js');
            const { p, r } = await openPeriod(ctx, id);
            const c = await countsOf(ctx, r, p);
            const rows = r.figures && c ? FIGURES[r.figures].rows.filter((x) => x.key in c.now) : [];
            return { title: `${r.name}, ${periodName(p.period_start, p.period_end)}`, name: `${r.name} ${periodName(p.period_start, p.period_end)}`, category: 'other', member_id: null, day: agencyDay(ctx, p.decided_at), sensitive: false, footer: r.name, body: join(line('Prepared for', r.goes_to), line('Period', `${day(p.period_start)} to ${day(p.period_end)}`), '', rows.length > 0 && join('## Figures', ...rows.map((x) => `- ${x.label}: ${c.now[x.key]}${c.before ? ` (period before: ${c.before[x.key] ?? 0})` : ''}`), ''), ...r.sections.map((s) => block(s.label, fillTokens(p.texts?.[s.key]?.text ?? '', c))), '## Approval', signed(ctx, 'Prepared by', p.asked_by_name, null, p.asked_at), signed(ctx, 'Approved by', p.decided_by_name, null, p.decided_at)) };
        },
    },
};
/** Files the copy of one finished version, once. */
async function fileCopy(ctx, object, id, version) {
    const key = [ctx.agency.id, object, id, version];
    const [claim] = await query(`insert into record_copy (agency_id, object, record_id, version, tries, created_at, first_at) values ($1,$2,$3,$4,1,$5,$5) on conflict (agency_id, object, record_id, version) do update set tries = record_copy.tries + 1, created_at = excluded.created_at where record_copy.document_id is null and record_copy.tries < 5 and record_copy.created_at < $5::timestamptz - interval '2 minutes' returning tries, first_at`, [...key, now()]);
    if (!claim)
        return;
    try {
        // An earlier try may have saved the file and stopped before it was noted here: that file is taken, not a second one made.
        if (claim.tries > 1) {
            const target = object === 'case_closing' ? (await query(`select episode_id::text as e from case_closing where id = $1`, [id]))[0]?.e : id;
            const [left] = await query(`select d.id from o_document d join doc_link l on l.document_id = d.id and l.record_id::text = $2 where d.agency_id = $1 and d.kind = 'record_copy' and d.deleted_at is null and d.created_at >= $3 and not exists (select 1 from record_copy c where c.document_id = d.id) order by d.created_at limit 1`, [ctx.agency.id, target, claim.first_at]);
            if (left) {
                await query(`update record_copy set document_id = $5, error = null where agency_id = $1 and object = $2 and record_id = $3 and version = $4`, [...key, left.id]);
                return;
            }
        }
        const c = await KINDS[object].make(ctx, id);
        if (!c)
            return;
        const pdf = c.document ? await documentToPdf({ ...c.document, title: c.title, agency: ctx.agency.name, footer: c.footer }) : await textToPdf({ title: c.title, body: `**${ctx.agency.name}**\n# ${c.title}\n${c.body ?? ''}`, agencyName: ctx.agency.name, footer: c.footer, fontSize: 10 });
        const links = object === 'case_closing' ? (await query(`select episode_id::text as e from case_closing where id = $1`, [id])).map((x) => ({ object: 'episode', recordId: x.e })) : object === 'required_report' ? [] : [{ object, recordId: id }];
        const doc = await createDocumentFromBuffer(ctx, pdf, { name: `${c.name}.pdf`, mime: 'application/pdf', category: c.category, kind: 'record_copy', source: 'record', locked: true, lockReason: 'This is a fixed copy of a finished record. A change to the record makes a new copy.', memberId: c.member_id, links, sensitive: c.sensitive, documentDate: c.day, description: KINDS[object].label });
        const old = await query(`select document_id from record_copy where agency_id = $1 and object = $2 and record_id = $3 and version <> $4 and document_id is not null`, key);
        await query(`update record_copy set document_id = $5, error = null where agency_id = $1 and object = $2 and record_id = $3 and version = $4`, [...key, doc.id]);
        if (old.length)
            await query(`update o_document set superseded_by_id = $2 where id = any($1::uuid[]) and superseded_by_id is null`, [old.map((x) => x.document_id), doc.id]);
    }
    catch (e) {
        const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
        await query(`update record_copy set error = $5 where agency_id = $1 and object = $2 and record_id = $3 and version = $4`, [...key, message]);
        console.error('Record copy:', object, message);
    }
}
/** Everything finished that has no copy yet, oldest work included. Runs every minute, a few at a time. */
export async function fileRecordCopies(agencyId, limit = 40, only) {
    const ctx = await systemCtx(agencyId);
    let n = 0;
    for (const [object, kind] of Object.entries(KINDS)) {
        if (n >= limit || (only && only.object !== object))
            continue;
        for (const x of await query(`select f.id, f.version from (${kind.find}) f where not exists (select 1 from record_copy c where c.agency_id = $1 and c.object = $2 and c.record_id = f.id and c.version = f.version and (c.document_id is not null or c.tries >= 5)) and ($4::text is null or f.id = $4) limit $3`, [agencyId, object, limit - n, only?.id ?? null])) {
            await fileCopy(ctx, object, x.id, x.version);
            n += 1;
        }
    }
    return n;
}
// Engine records are filed as soon as they are finished; the job catches the rest.
onRecordEvent(async ({ type, ctx, object, record }) => { if (type === 'deleted' || !['care_plan', 'note', 'form_response', 'referral_out'].includes(object) || !(record.approved_at || record.signed_at || record.sent_on))
    return; await fileRecordCopies(ctx.agency.id, 1, { object, id: String(record.id) }).catch((e) => console.error('Record copy:', e)); });
