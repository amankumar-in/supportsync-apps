// The health plan's forms that were started for a member, as rows of the list of every form of that member: the name, when and by whom it was signed or sent, and how it stands. The row opens the form.
import { useQueries, useQuery } from '@tanstack/react-query';
import { useMeta } from '../../lib/meta';
import type { RowItem } from '../../ui/Cards';
import { getForm, getStarted, STATUS, statusOf, finalLabel, type StartedForm } from './api';
import { handStatus } from './hand';

/** `day` writes a date in few words, as the list around these rows does. */
export function useStarted(memberId: string | undefined, day: (date: string) => string) {
  const { can } = useMeta(); const q = useQuery({ queryKey: ['plan-form-started', memberId], queryFn: () => getStarted(memberId!), enabled: Boolean(memberId) && can('plan_form.view') });
  const forms = q.data?.forms ?? [];
  // A draft is asked for itself, because only its boxes say how it stands.
  const drafts = forms.filter((f) => f.status === 'draft' && !f.byHand); const views = useQueries({ queries: drafts.map((f) => ({ queryKey: ['plan-form', f.id, 'pages'], queryFn: () => getForm(f.id) })) });
  const row = (f: StartedForm): RowItem => {
    const view = views[drafts.findIndex((d) => d.id === f.id)]?.data;
    const stands = f.byHand ? handStatus(f) : f.answer === 'accepted' ? { label: 'Accepted' } : view ? statusOf(view) : f.status === 'finalized' ? { label: finalLabel(f.finalKind) } : STATUS[f.status] ?? { label: f.status };
    const signed = f.finalizedAt && f.status !== 'draft' ? `${finalLabel(f.finalKind)} ${day(f.finalizedAt)}${f.signedBy ? ` by ${f.signedBy}` : ''}` : null; const sent = f.sentAt ? `sent ${day(f.sentAt)}` : null;
    const letter = /\(Form\s+([A-Z])\)/.exec(f.title)?.[1]; const about = [letter ? `Form\u00a0${letter}` : f.plan, f.version > 1 && `version ${f.version}`].filter(Boolean).join(', ');
    const how = signed && f.status === 'finalized' ? signed : [stands.label, signed && sent ? `${signed}, ${sent}` : signed ?? sent].filter(Boolean).join('. ');
    return { key: `plan-${f.id}`, icon: 'assessment', tone: f.status === 'rejected' ? 'warn' : signed ? 'good' : 'none', title: f.kind === 'assessment' && f.plan ? `${f.plan} comprehensive assessment` : f.title, note: [about, how].filter(Boolean).join('. '), to: `/plan-forms/${f.id}` };
  };
  return { forms, row };
}
