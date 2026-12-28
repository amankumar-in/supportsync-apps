// The Care plan place of a member: the plan of the open case to read at once with its one next step (PlanPlace.tsx), or the ways to begin one (NoPlan.tsx).
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { AskAdmin } from '../../../platform/denied';
import { Choose } from '../../../ui/Choose';
import { Nothing, Panel } from '../../../ui/Page';
import { useListCase } from '../../members/ListCase';
import { useMemberEpisodes } from '../api';
import { usePickLabel } from '../shared';
import { useAssessmentState } from './assessment-state';
import { useEpisodePlans, usePlan } from './data';
import { NoPlan } from './NoPlan';
import { PlanPlace } from './PlanPlace';

const Wait = () => <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>;
const Failed = ({ what, again }: { what: string; again: () => void }) => <Panel><Nothing title={`${what} could not be loaded`} action={<Button onClick={again}>Try again</Button>} /></Panel>;

export function MemberCarePlanTab({ member }: { member?: RecordRow }) {
  const memberId = member?.id; const name = String(member?.preferred_name || member?.first_name || 'The member'); const { can } = useMeta(); const label = usePickLabel(); const [, setParams] = useSearchParams();
  const episodes = useMemberEpisodes(can('care_plan.view') ? memberId : undefined); const list = episodes.data ?? []; const chosen = useListCase(memberId || undefined);
  const episode = list.find((e) => e.id === chosen) ?? list.find((e) => e.stage !== 'closed') ?? list[0]; const plans = useEpisodePlans(episode?.id); const assessment = useAssessmentState(episode, name);
  // A new version is written while the approved one stays in effect: the one that is worked on stands first, and one press shows the other.
  const { draft, current } = plans.data ?? { draft: null, current: null }; const all = plans.data?.plans ?? []; const [picked, setPicked] = useState<string | null>(null); const both = draft && current; const planId = both && picked && [draft.id, current.id].includes(picked) ? picked : (draft ?? current)?.id; const plan = usePlan(planId);

  if (!memberId) return null;
  if (!can('care_plan.view')) return <Panel><Nothing title="Your role does not open care plans"><AskAdmin /></Nothing></Panel>;
  if (episodes.isLoading) return <Wait />;
  if (episodes.error) return <Failed what="The cases" again={() => void episodes.refetch()} />;
  if (!episode) return <Panel><Nothing title="No case yet" action={can('referral.view') ? <Link to="/referrals"><Button>Referral inbox</Button></Link> : undefined}>A care plan belongs to a case. A case opens when a referral for {name} is accepted.</Nothing></Panel>;
  const version = (id: string) => all.find((p) => p.id === id);
  return (
    <div className="plc-stack">
      {(list.length > 1 || both) && <div className="mpn-choices">
        {list.length > 1 && <Choose view label="Case" value={episode.id} onChange={(id) => { setPicked(null); setParams((p) => { const n = new URLSearchParams(p); n.set('case', id); return n; }, { replace: true }); }} options={list.map((e) => ({ value: e.id, label: `${e._labels?.program_id ?? 'Program'}, ${label('episode_stage', e.stage)}` }))} />}
        {both && <Choose view label="Version" value={planId} onChange={(id) => setPicked(id)} options={[draft, current].map((p) => ({ value: p.id, label: `Version ${version(p.id)?.version ?? ''}, ${p.id === current.id ? 'in effect' : label('care_plan_status', version(p.id)?.status).toLowerCase()}` }))} />}
      </div>}
      {plans.isLoading || !assessment.ready ? <Wait /> : plans.error ? <Failed what="The care plans" again={() => void plans.refetch()} /> : assessment.failed ? <Failed what="The assessment behind the plan" again={assessment.retry} />
        : !planId ? <NoPlan key={episode.id} episode={episode} name={name} assessment={assessment} last={all[0]} />
          : plan.isLoading ? <Wait /> : plan.error || !plan.data ? <Failed what="The care plan" again={() => void plan.refetch()} />
            : <PlanPlace key={planId} view={plan.data} name={name} assessment={assessment} current={current?.id ?? null} reload={() => { void plan.refetch(); void plans.refetch(); }} />}
    </div>
  );
}
