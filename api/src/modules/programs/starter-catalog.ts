// The programs SupportSync ships as a start (PROG-019, PROG-262): a name, other names people search for, the words the program uses, the closing checklist and the
// task templates of its daily work. Nothing here belongs to a health plan: no form, deadline, code, route or contact. Those stay empty until the agency records what
// its own plan says. `research` says how much of the statewide rules has been read for the program (docs/requirements/13-workflows-by-program-and-plan.md).
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord } from '../../platform/engine.js';
import { getPicklist } from '../../platform/registry.js';
import { servicesOf } from './services-list.js';

export interface StarterTask { name: string; subject: string; type: string; checklist?: string[] }
export interface StarterProgram { type: string; code: string; name: string; about: string; aliases: string[]; research: 'researched' | 'partly' | 'not_researched'; words?: { member?: string; episode?: string; visit?: string }; closing: string[]; tasks: StarterTask[] }
const t = (name: string, subject: string, type: string, checklist?: string[]): StarterTask => ({ name, subject, type, ...(checklist ? { checklist } : {}) });
const CLOSE = ['The member was told that the program ends', 'Open referrals and tasks were finished or handed over', 'Consents that end with the program were reviewed'];

export const STARTER_PROGRAMS: StarterProgram[] = [
  { type: 'ecm', code: 'ECM', name: 'Enhanced Care Management', aliases: ['ECM'], research: 'partly', about: 'One lead care manager coordinates health and social care for a member with complex needs.', closing: ['The member was told that the program ends', 'The health plan was told the reason', ...CLOSE.slice(1)],
    tasks: [t('ECM: first outreach', 'First outreach to the member', 'outreach_attempt'), t('ECM: comprehensive assessment', 'Complete the comprehensive assessment', 'to_do'), t('ECM: care plan', 'Write the care plan with the member', 'to_do', ['Goals in the member’s own words', 'Who does what', 'Copy offered to the member']), t('ECM: warm handoff', 'Hand the member over to the next team', 'follow_up')] },
  { type: 'cs', code: 'CS', name: 'Community Supports', aliases: ['Community Support', 'ILOS', 'In lieu of services'], research: 'partly', about: 'Services such as housing navigation or medically tailored meals. Each service is tracked as a separate case.', closing: ['The outcome of the service was recorded', 'The health plan was told the reason', ...CLOSE],
    tasks: [t('Community Supports: check the criteria', 'Check that the member meets the criteria of the service', 'eligibility_check'), t('Community Supports: request authorization', 'Ask the plan to authorize the service', 'authorization', ['Evidence for each criterion', 'Member agreed to the referral']), t('Community Supports: check the delivery', 'Check that the service was received', 'follow_up')] },
  { type: 'street', code: 'FM', name: 'Field Medicine', aliases: ['Street Medicine'], research: 'partly', about: 'Health care for people without housing, where they live.', words: { member: 'Patient', visit: 'Encounter' }, closing: CLOSE,
    tasks: [t('Field Medicine: find the patient again', 'Look for the patient at the places they are known to stay', 'outreach_attempt'), t('Field Medicine: link to primary care', 'Connect the patient with primary care', 'follow_up')] },
  { type: 'prerelease', code: 'JIPRE', name: 'Justice-involved pre-release services', aliases: ['Pre-release', '90-day pre-release'], research: 'partly', about: 'Health services before a person leaves a jail, prison or youth facility.', words: { member: 'Client' }, closing: ['The release date was confirmed', 'The care manager after release has met the client', ...CLOSE.slice(1)],
    tasks: [t('Pre-release: reentry care plan', 'Write the reentry care plan', 'to_do'), t('Pre-release: warm handoff', 'Hold the warm handoff with the care manager after release', 'follow_up')] },
  { type: 'reentry', code: 'JIECM', name: 'Justice-involved ECM after release', aliases: ['Reentry', 'Justice-involved'], research: 'partly', about: 'Enhanced Care Management for people coming home from custody.', closing: ['The health plan was told the reason', ...CLOSE],
    tasks: [t('Reentry: first meeting', 'Meet the member after release', 'follow_up'), t('Reentry: medication and supplies', 'Check that the member has the medication and equipment given at release', 'follow_up')] },
  { type: 'chw', code: 'CHW', name: 'Community Health Worker Services', aliases: ['CHW', 'Promotora', 'Promotores'], research: 'partly', about: 'Health education, navigation, screening and support by community health workers.', closing: CLOSE,
    tasks: [t('CHW: recommendation', 'Get the recommendation of a licensed provider', 'document_needed'), t('CHW: plan of care', 'Ask the licensed provider for a plan of care', 'document_needed')] },
  { type: 'doula', code: 'DOULA', name: 'Doula Services', aliases: ['Doula', 'Birth worker'], research: 'partly', about: 'Support before, during and after birth.', words: { member: 'Client' }, closing: CLOSE,
    tasks: [t('Doula: recommendation', 'Put the recommendation for doula services on file', 'document_needed'), t('Doula: postpartum visit', 'Offer the postpartum visit', 'follow_up')] },
  { type: 'ccm', code: 'CCM', name: 'Complex Care Management', aliases: ['CCM'], research: 'partly', about: 'Care management for members with higher needs who are not in Enhanced Care Management.', closing: CLOSE,
    tasks: [t('CCM: assessment', 'Complete the assessment', 'to_do'), t('CCM: reassessment', 'Assess the member again', 'review')] },
  { type: 'tcs', code: 'TCS', name: 'Transitional Care Services', aliases: ['TCS', 'Care transitions'], research: 'partly', about: 'Support when a member moves from a hospital or facility to another place of care.', closing: ['The follow-up appointment took place or was offered', ...CLOSE],
    tasks: [t('Transition: contact after discharge', 'Contact the member after discharge', 'call'), t('Transition: medication check', 'Compare the medication before and after the stay', 'review'), t('Transition: follow-up appointment', 'Book the follow-up appointment', 'follow_up')] },
  { type: 'asthma', code: 'ASTHMA', name: 'Asthma Preventive Services', aliases: ['Asthma education', 'Asthma remediation'], research: 'partly', about: 'Asthma education and a check of the home for triggers.', closing: CLOSE,
    tasks: [t('Asthma: home assessment', 'Check the home for asthma triggers', 'to_do'), t('Asthma: education', 'Teach asthma self-management', 'follow_up')] },
  { type: 'maternal', code: 'MATERNAL', name: 'Maternal and Perinatal Services', aliases: ['Perinatal', 'CPSP'], research: 'partly', about: 'Care and support during pregnancy and after birth.', words: { member: 'Client' }, closing: CLOSE,
    tasks: [t('Perinatal: first assessment', 'Complete the first perinatal assessment', 'to_do'), t('Perinatal: postpartum follow-up', 'Follow up after the birth', 'follow_up')] },
  { type: 'capts', code: 'CAPTS', name: 'County Parenting Classes', aliases: ['Parenting classes', 'CAPTS'], research: 'partly', about: 'Classes and groups that a county pays for, with attendance and progress reports.', words: { member: 'Participant', visit: 'Session' }, closing: ['The certificate or the reason for leaving was recorded', 'The county was told'],
    tasks: [t('Classes: first contact', 'Contact the participant after the county’s referral', 'call'), t('Classes: progress report', 'Write the progress report for the county', 'document_needed')] },
  { type: 'bh', code: 'BH', name: 'Behavioral Health', aliases: ['Mental health', 'Counseling', 'Therapy'], research: 'partly', about: 'Counseling and therapy. The health plan, the county and fee-for-service each have rules of their own.', words: { member: 'Client', visit: 'Session' }, closing: ['A discharge summary was written', 'Safety and crisis contacts were given', ...CLOSE],
    tasks: [t('Behavioral health: screening', 'Screen the client and choose the right system of care', 'to_do'), t('Behavioral health: treatment plan review', 'Review the treatment plan', 'review')] },
  { type: 'foster', code: 'FC', name: 'Foster Care', aliases: ['Foster family agency', 'FFA'], research: 'not_researched', about: 'Care for children placed with resource families.', words: { member: 'Child', episode: 'Placement' }, closing: ['The child’s records went to the next placement', 'The county worker was told'],
    tasks: [t('Foster care: visit the child', 'Visit the child in the home', 'follow_up'), t('Foster care: court report', 'Write the report for the court', 'document_needed')] },
];
export const starterProgram = (type: string) => STARTER_PROGRAMS.find((p) => p.type === type);
/** The program record a starter makes. Every number and every plan's answer stays empty. */
export const starterValues = (s: StarterProgram): Record<string, unknown> => ({
  name: s.name, code: s.code, type: s.type, status: 'active', description: s.about, aliases: s.aliases, research: s.research, closing_steps: s.closing.join('\n'), services_offered: servicesOf(s.type).map((x) => x.label),
  ...(s.words?.member ? { word_member: s.words.member } : {}), ...(s.words?.episode ? { word_episode: s.words.episode } : {}), ...(s.words?.visit ? { word_visit: s.words.visit } : {}),
});
/** A task template without a due day: how long it may take is the agency's own answer or its plan's. */
export const starterTaskValues = (x: StarterTask): Record<string, unknown> => ({ name: x.name, subject: x.subject, type: x.type, priority: 'normal', active: true, ...(x.checklist ? { subtask_list: x.checklist.join('\n') } : {}) });

const researchLabel = (v: string) => getPicklist('program_research')?.options.find((o) => o.value === v)?.label ?? v;
defineAction({
  name: 'list_starter_programs', title: 'View starter programs', effect: 'read', permission: ['program.view'], description: 'The programs that come ready with SupportSync, how much of the statewide rules has been researched for each, and which the agency already has.',
  input: z.object({}),
  run: async (ctx: Ctx) => {
    const have = await query<{ type: string; name: string }>(`select type, name from o_program where agency_id = $1 and deleted_at is null order by created_at`, [ctx.agency.id]);
    return { programs: STARTER_PROGRAMS.map((s) => ({ type: s.type, name: s.name, about: s.about, research: s.research, research_label: researchLabel(s.research), tasks: s.tasks.length, closing_steps: s.closing.length, has: have.find((h) => h.type === s.type)?.name ?? null })) };
  },
});
defineAction({
  name: 'add_starter_program', title: 'Add starter program', effect: 'change', permission: ['program.create'], description: 'Adds one of the ready-made programs with its words, closing checklist and task templates. Rules, forms and deadlines of a health plan stay empty until the agency records them.',
  input: z.object({ type: z.string().min(1, 'Program is required.').describe('The type of the program, from list_starter_programs.'), name: z.string().trim().max(200).nullish().describe('Its name at this agency. Leave out for the usual name.') }),
  run: async (ctx: Ctx, i: { type: string; name?: string | null }) => {
    const s = starterProgram(i.type); if (!s) throw fieldError('type', 'Choose one of the programs.'); const name = i.name || s.name;
    const [same] = await query(`select 1 from o_program where agency_id = $1 and deleted_at is null and lower(name) = lower($2)`, [ctx.agency.id, name]); if (same) throw conflict(`A program called “${name}” already exists.`);
    const [code] = await query(`select 1 from o_program where agency_id = $1 and deleted_at is null and lower(code) = lower($2)`, [ctx.agency.id, s.code]);
    const program = await createRecord(ctx, 'program', { ...starterValues(s), name, ...(code ? { code: null } : {}) });
    // The task templates are part of the program: whoever may add the one gets the other. One that is already there is left as it is.
    const old = new Set((await query<{ name: string }>(`select lower(name) as name from o_task_template where agency_id = $1 and deleted_at is null`, [ctx.agency.id])).map((r) => r.name)); let tasks = 0;
    for (const x of s.tasks) if (!old.has(x.name.toLowerCase())) { await createRecord(ctx, 'task_template', starterTaskValues(x), { system: true }); tasks += 1; }
    return { id: String(program.id), name, tasks };
  },
});
defineAction({
  name: 'list_program_names', title: 'View program names', effect: 'read', permission: ['program.view'], description: 'The agency’s programs with their type, and the services of each that a referral or a case can be for.',
  input: z.object({}),
  run: async (ctx: Ctx) => ({ programs: (await query<{ id: string; name: string; type: string }>(`select id, name, type from o_program where agency_id = $1 and deleted_at is null and coalesce(status, 'active') <> 'inactive' order by name`, [ctx.agency.id])).map((p) => ({ ...p, services: servicesOf(p.type).filter((s) => !s.key.startsWith('dv_')).map((s) => ({ key: s.key, label: s.label })) })) }),
});
