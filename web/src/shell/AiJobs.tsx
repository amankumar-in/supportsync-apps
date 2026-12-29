// The small sign that the AI is still writing while the person is elsewhere (api ai/long-job), and the way back to it. When a job ends the bell is
// asked at once, so that its toast does not wait for the next round. Precedent: Google Drive's upload chip at the foot of the page (Mobbin).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router';
import { act } from '../modules/cards/data';
import { Icon } from '../ui/Icon';

interface Running { what: string; link: string }

export function AiJobs() {
  const client = useQueryClient(); const { pathname } = useLocation();
  const jobs = useQuery({ queryKey: ['ai-jobs'], queryFn: () => act<{ jobs: Running[] }>('list_ai_jobs', {}), refetchInterval: (q) => (q.state.data?.jobs.length ? 4000 : 60_000), retry: false }).data?.jobs ?? [];
  const had = useRef(0);
  useEffect(() => { if (jobs.length < had.current) void client.invalidateQueries({ queryKey: ['notifications'] }); had.current = jobs.length; }, [jobs.length, client]);
  // Where the writing shows, it speaks for itself.
  const away = jobs.filter((j) => j.link.split('?')[0] !== pathname); const first = away[0];
  if (!first) return null;
  return <Link className="ai-going" to={first.link}><span className="ai-going-ring" aria-hidden><Icon name="ai" size={16} /></span><span>{away.length > 1 ? `AI is writing ${away.length} things` : 'AI is writing'}</span></Link>;
}
