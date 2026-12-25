// The next step of each member, beside the name in the members list: the same one that the member's page shows first (a late task, what the open case
// needs next, or the next open task). Late in red, today in amber, as on the task list.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { hideName, usePrivacy } from '../../lib/privacy';
import { useSize } from '../../ui/size';

interface Step { title: string; tone: string; link: string | null; due: string | null; name: string | null }

export function useNextStep(ids: string[]) {
  const [privacy] = usePrivacy(); const phone = useSize() === 'phone'; const { can } = useMeta(); const on = can('member.view');
  const steps = useQuery({ queryKey: ['records', 'task', 'next-step', ids], queryFn: () => act<{ today: string; steps: Record<string, Step | null> }>('list_next_steps', { member_ids: ids }), enabled: on && ids.length > 0, staleTime: 30_000 });
  if (!on) return null;
  return (id: string) => {
    if (steps.isError) return <span className="ss-quiet">Not loaded</span>;
    if (!steps.data) return null;
    const t = steps.data.steps[id]; if (!t) return <span className="ss-quiet">None</span>;
    const today = steps.data.today; const short = (d: string) => formatDate(d).replace(/, \d{4}$/, '');
    const words = <><span>{privacy && t.name ? hideName(t.title, t.name) : t.title}</span><small>{!t.due ? (t.tone === 'bad' ? 'Late' : 'No due date') : t.due < today ? `Late, due ${short(t.due)}` : t.due === today ? 'Today' : short(t.due)}</small></>;
    const look = `ls-next${t.tone === 'bad' || (t.due && t.due < today) ? ' is-late' : t.due === today ? ' is-today' : ''}`;
    // On a phone the whole row is one thing to tap and it opens the member, where the step stands first.
    return t.link && !phone ? <Link to={t.link} className={look}>{words}</Link> : <span className={look}>{words}</span>;
  };
}
