// Onboarding scorecard. Pure: no database, no clock. Ported from the research scorecard (questionnaire/scorecard.py).
// "Unsure" and blank are open, not "No". A per-plan question stays open until every selected plan has a value.
import { PLANS, PROGRAMS } from '../registry.js';
import { BLOCK_IF_NO, PLANNING_FACT_QUESTIONS, SCORECARD_NOTICE } from './defaults.js';
const blank = (text) => typeof text !== 'string' || text.trim() === '' || text.trim().toLowerCase() === 'unsure';
/** The value a per-plan answer holds for one plan, whether it was stored as text or as { value, documentRef }. */
export function perPlanEntry(answer, planId) {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer))
        return null;
    const raw = answer[planId];
    if (typeof raw === 'string')
        return { value: raw };
    if (raw && typeof raw === 'object') {
        const entry = raw;
        return { value: typeof entry.value === 'string' ? entry.value : '', documentRef: typeof entry.documentRef === 'string' ? entry.documentRef : null, programs: Array.isArray(entry.programs) ? entry.programs.map(String) : [] };
    }
    return null;
}
/** Plans a per-plan answer is still open for. With no plan selected yet, the question is simply not answered. */
export function openPlans(answer, selectedPlans) {
    return selectedPlans.filter((planId) => blank(perPlanEntry(answer, planId)?.value));
}
export function isOpen(question, answer, selectedPlans = []) {
    if (question.type === 'per_plan')
        return selectedPlans.length === 0 || openPlans(answer, selectedPlans).length > 0;
    if (answer === null || answer === undefined)
        return true;
    if (typeof answer === 'string')
        return blank(answer);
    if (typeof answer === 'number')
        return Number.isNaN(answer);
    if (Array.isArray(answer))
        return answer.length === 0;
    if (typeof answer === 'object')
        return Object.keys(answer).length === 0;
    return false;
}
/** Throws when an answer names a question that is not in the questionnaire. */
export function assertKnownQuestions(questions, answers) {
    const known = new Set(questions.map((q) => q.id));
    const unknown = Object.keys(answers).filter((id) => !known.has(id)).sort();
    if (unknown.length)
        throw new Error(`These are not questions in the questionnaire: ${unknown.join(', ')}.`);
}
const planName = (id) => PLANS.find((p) => p.id === id)?.shortName ?? id;
export function score(questions, answers, selectedPlans = []) {
    assertKnownQuestions(questions, answers);
    const sections = new Map();
    const blockers = [];
    const followUps = [];
    for (const q of questions) {
        const answer = answers[q.id];
        const open = isOpen(q, answer, selectedPlans);
        const section = sections.get(q.section) ?? { section: q.section, required: 0, answered: 0, percent: 100 };
        sections.set(q.section, section);
        if (q.required) {
            section.required += 1;
            if (open)
                followUps.push(q.id);
            else
                section.answered += 1;
        }
        if (!q.blocksGoLive)
            continue;
        if (q.type === 'per_plan' && selectedPlans.length > 0 && open) {
            const plans = openPlans(answer, selectedPlans);
            blockers.push({ questionId: q.id, question: q.text, reason: 'open_for_plans', openPlans: plans, text: `Open for ${plans.map(planName).join(', ')}` });
        }
        else if (open) {
            blockers.push({ questionId: q.id, question: q.text, reason: 'not_answered', openPlans: [], text: typeof answer === 'string' && answer.trim().toLowerCase() === 'unsure' ? 'Answered "Unsure", which counts as open' : 'Not answered' });
        }
        else if (BLOCK_IF_NO.includes(q.id) && String(answer).trim().toLowerCase() === 'no') {
            blockers.push({ questionId: q.id, question: q.text, reason: 'answered_no', openPlans: [], text: 'Answered "No"' });
        }
    }
    for (const s of sections.values())
        s.percent = s.required ? Math.round((100 * s.answered) / s.required) : 100;
    return { sections: [...sections.values()], blockers, followUps, readyForGoLiveReview: blockers.length === 0, notice: SCORECARD_NOTICE };
}
/** Blockers that stand next to one cell: every general blocker, and a per-plan blocker only where it names this plan. */
export const blockersForPlan = (blockers, planId) => blockers.filter((b) => b.reason !== 'open_for_plans' || b.openPlans.includes(planId));
/**
 * Compliance settings the answers turn on. Q04 yes or unsure -> Part 2. Q21 yes -> recording and AI.
 * Any entered Q18 value -> confidential address; whether a count of zero turns it on is a setting that is not confirmed.
 */
export function deriveCompliance(answers, options) {
    const text = (id) => String(answers[id] ?? '').trim().toLowerCase();
    const q18 = answers.Q18;
    const entered = q18 !== null && q18 !== undefined && q18 !== '' && !Number.isNaN(Number(q18));
    return [
        { key: 'part2', label: 'Part 2 record protections', questionId: 'Q04', answer: answers.Q04 ?? null, on: ['yes', 'unsure'].includes(text('Q04')), note: 'Part 2 tags and stricter consent rules are on. A lawyer needs to review whether Part 2 applies.' },
        { key: 'recordingAi', label: 'Recording and AI', questionId: 'Q21', answer: answers.Q21 ?? null, on: text('Q21') === 'yes', note: 'Needs the recording consent template and a check that everyone on the call agreed before recording starts.' },
        { key: 'confidentialAddress', label: 'Confidential address substitution', questionId: 'Q18', answer: q18 ?? null, on: entered && (Number(q18) !== 0 || options.zeroCountTurnsOn), note: 'Address substitution is on for the agency.' },
    ];
}
/** Q22 to Q27 as planning facts for the language, messaging, billing and migration set-up. They change no setting. */
export function planningFacts(questions, answers) {
    const out = {};
    for (const id of PLANNING_FACT_QUESTIONS) {
        const q = questions.find((x) => x.id === id);
        if (q && !isOpen(q, answers[id]))
            out[id] = { question: q.text, answer: answers[id] };
    }
    return out;
}
/** Every cell the selections call for: each selected plan with each program picked in Q09 that is in the program list. */
export function cellsFromSelections(selectedPlans, q09) {
    const programs = (Array.isArray(q09) ? q09.map(String) : []).filter((key) => PROGRAMS.some((p) => p.key === key));
    const plans = selectedPlans.filter((id) => PLANS.some((p) => p.id === id));
    return plans.flatMap((planId) => programs.map((program) => ({ planId, program })));
}
/** Checks an answer's shape against the question type. Returns a plain-language problem, or null. */
export function answerProblem(question, value) {
    if (value === null || value === undefined || value === '')
        return null;
    switch (question.type) {
        case 'text': return typeof value === 'string' ? null : 'This answer is text.';
        case 'yes_no': return ['yes', 'no'].includes(String(value)) ? null : 'Answer Yes or No.';
        case 'yes_no_unsure': return ['yes', 'no', 'unsure'].includes(String(value)) ? null : 'Answer Yes, No or Unsure.';
        case 'number': return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? null : 'Enter a number.';
        case 'list': return Array.isArray(value) && value.every((v) => typeof v === 'string') ? null : 'This answer is a list.';
        case 'table': return Array.isArray(value) && value.every((v) => v && typeof v === 'object') ? null : 'This answer is a table.';
        case 'file': return Array.isArray(value) && value.every((v) => v && typeof v === 'object' && typeof v.name === 'string' && v.name.trim()) ? null : 'List each file by its name.';
        case 'per_plan': {
            if (typeof value !== 'object' || Array.isArray(value))
                return 'Give one answer for each health plan.';
            const unknown = Object.keys(value).filter((id) => !PLANS.some((p) => p.id === id));
            return unknown.length ? `"${unknown[0]}" is not a health plan in the plan list (P01 to P24).` : null;
        }
    }
}
