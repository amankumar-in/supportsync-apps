// The next step of each member, beside the name in the members list: the same one that the member's page shows first (a late task, what the open case
// needs next, or the next open task). Late in red, today in amber, as on the task list.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { dueWords } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { hideName, usePrivacy } from '../../lib/privacy';
import { useSize } from '../../ui/size';

interface Step { title: string; tone: string; link: string | null; due: string | null; name: string | null; now?: boolean }

export function useNextStep(ids: string[]) {
  const [privacy] = usePrivacy(); const phone = useSize() === 'phone'; const { can } = useMeta(); const on = can('member.view');
  const steps = useQuery({ queryKey: ['records', 'task', 'next-step', ids], queryFn: () => act<{ today: string; steps: Record<string, Step | null> }>('list_next_steps', { member_ids: ids }), enabled: on && ids.length > 0, staleTime: 30_000 });
  if (!on) return null;
  return (id: string) => {
    if (steps.isError) return <span className="ss-quiet">Not loaded</span>;
    if (!steps.data) return <span className="lk-wait" aria-hidden />;
    const t = steps.data.steps[id]; if (!t) return null;
    const due = dueWords(t.due, steps.data.today); const late = t.tone === 'bad' || due.look === 'is-late';
    const title = privacy && t.name ? hideName(t.title, t.name) : t.title;
    const what = <span title={title}>{title}</span>; const when = (due.words || late) && <small>{t.now ? 'Now' : due.words || 'Late'}</small>;
    // On a phone the two are one text of at most two lines, and the day stands first, so that it is never what is cut.
    const words = phone ? <>{when}{what}</> : <>{what}{when}</>;
    const look = `ls-next${late ? ' is-late' : due.look ? ` ${due.look}` : ''}`;
    // On a phone the whole row is one thing to tap and it opens the member, where the step stands first.
    return t.link && !phone ? <Link to={t.link} className={look}>{words}</Link> : <span className={look}>{words}</span>;
  };
}
