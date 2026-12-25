// Which of a plan's forms is the one for this case (PROG-016, PROG-241). A plan may publish one form for adults and one for children, one for referrers under contract and one
// for everybody else, or one for a county. Exactly one that fits is used. None, or more than one, is a person's question: it becomes a task for the case's own people, and the
// product never picks. A fact nobody recorded never counts as a match.
import { createTask, closeTask } from '../clinical/common.js';
import type { Ctx } from '../../lib/context.js';
import { formProgram, misfit, type Subject } from './facts.js';
import type { FormDef } from './maps.js';

/** The kinds of which a plan wants one for a case. Of the others, such as consents, several may stand side by side. */
export const ONE_OF = ['referral', 'authorization', 'discontinuation'];
const NAME: Record<string, string> = { referral: 'referral form', authorization: 'authorization form', discontinuation: 'discontinuation form' };
/** One form in its languages. */
export const familyOf = (id: string) => id.replace(/-(EN|ES|ENES)$/, '');
export interface FormChoice { kind: string; state: 'one' | 'none' | 'several'; title: string; why: string | null; forms: string[] }

/** What the recorded facts say, one line per kind the plan has a form for. */
export function choicesOf(s: Subject, kinds: string[] = ONE_OF): FormChoice[] {
  const all = s.sets.filter((x) => x.planId).flatMap((set) => set.forms.filter((f) => !s.program || !formProgram(f, set) || formProgram(f, set) === s.program));
  return kinds.filter((k) => ONE_OF.includes(k)).flatMap((kind): FormChoice[] => {
    const groups = new Map<string, FormDef[]>(); for (const f of all) if (f.kind === kind) groups.set(familyOf(f.id), [...(groups.get(familyOf(f.id)) ?? []), f]); if (!groups.size) return [];
    const each = [...groups.values()].map((g) => ({ g, no: g.map((f) => misfit(s, f)) })); const fit = each.filter((x) => x.no.some((n) => !n)); const ids = fit.flatMap((x) => x.g.filter((_, i) => !x.no[i]).map((f) => f.id));
    if (fit.length === 1) return [{ kind, state: 'one', title: '', why: null, forms: ids }];
    if (fit.length > 1) return [{ kind, state: 'several', title: `More than one ${NAME[kind]} fits`, why: `${fit.map((x) => `“${x.g[0]!.title}”`).join(' and ')} may apply. Choose the one the plan asks for.`, forms: ids }];
    const unknown = [...new Set(each.flatMap((x) => x.no).flatMap((n) => (n?.unknown ? [n.why] : [])))];
    return [{ kind, state: 'none', title: `No ${NAME[kind]} can be chosen yet`, why: unknown.length ? unknown.join(' ') : `None of the plan’s forms on file covers this case. Ask the plan which one it wants.`, forms: [] }];
  });
}

const keyOf = (s: Subject, kind: string) => `form_choice:${String(s.referral?.id ?? s.episode?.id ?? s.member?.id)}:${kind}`;
/** Keeps one open task for each question, with the person who works the case, and closes it once one form is left or a form was started. */
export async function syncChoices(ctx: Ctx, s: Subject, choices: FormChoice[], started: (kind: string) => boolean): Promise<void> {
  const decided = !s.episode && s.referral && ['declined', 'duplicate', 'closed'].includes(String(s.referral.status)); const over = decided || s.episode?.stage === 'closed';
  for (const c of choices) {
    // An authorization or an ending is asked for when the case is there; before that nobody needs the form.
    const early = c.kind === 'authorization' ? !s.episode : c.kind === 'discontinuation' ? s.episode?.stage !== 'closing' : false;
    if (c.state === 'one' || over || started(c.kind)) { await closeTask(ctx, keyOf(s, c.kind)); continue; } if (early) continue;
    const owner = s.episode ? s.episode.care_manager_id ?? s.episode.supervisor_id ?? s.referral?.owner_id : s.referral?.owner_id;
    await createTask(ctx, { subject: `Choose the plan’s ${NAME[c.kind]}`, short: 'Choose the plan’s form', description: `${c.title}. ${c.why ?? ''}`, type: 'review', assignee_id: (owner as string | null) ?? null, member_id: s.member ? String(s.member.id) : null, episode_id: s.episode ? String(s.episode.id) : null, source: 'system', source_key: keyOf(s, c.kind), ...(s.referral ? { links: { referral_id: String(s.referral.id) } } : {}) });
  }
}
