// The next step of each member, beside the name in the members list: the same one that the member's page shows first (what is
// late, else what is due first), with its day and the person when it is somebody else's. Late in red, today in amber, as on the task list.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { dueWords } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useSize } from '../../ui/size';

interface Step { title: string; /** The same in a few words, for this row. */ short: string | null; tone: string; link: string | null; due: string | null; name: string | null; /** Whose work it is, when it is not the reader’s own. */ who: string | null; /** How many other tasks of the member are late. */ late: number }

export function useNextStep(ids: string[]) {
  const { can } = useMeta(); const on = can('member.view'); const phone = useSize() === 'phone';
  const steps = useQuery({ queryKey: ['records', 'task', 'next-step', ids], queryFn: () => act<{ today: string; steps: Record<string, Step | null> }>('list_next_steps', { member_ids: ids }), enabled: on && ids.length > 0, staleTime: 30_000 });
  if (!on) return null;
  return (id: string) => {
    if (steps.isError) return <span className="ss-quiet">Not loaded</span>;
    if (!steps.data) return null;
    const t = steps.data.steps[id]; if (!t) return null;
    const due = dueWords(t.due, steps.data.today); const late = t.tone === 'bad' || due.look === 'is-late';
    // The short words never name the member, whom the row already names; without them the whole sentence stands.
    const title = t.short || t.title;
    // A phone row has two lines, so the day is as short as on the task list and leaves its year out when it is near; a colleague is their first name.
    const near = t.due && Date.parse(t.due) - Date.parse(steps.data.today) < 180 * 86_400_000;
    const day = phone ? dueWords(t.due, steps.data.today, true).words.replace(near ? /, \d{4}$/ : /$^/, '') : due.words;
    const who = t.who?.split(' ')[0];
    const words = <><span title={title}>{title}</span>{(day || late || who) && <small>{[day || (late ? 'Late' : ''), who].filter(Boolean).join(', ')}</small>}</>;
    const look = `ls-next${late ? ' is-late' : due.look ? ` ${due.look}` : ''}`;
    return t.link ? <Link to={t.link} className={look}>{words}</Link> : <span className={look}>{words}</span>;
  };
}
