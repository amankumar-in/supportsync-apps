// The care plan tab of the member chart: choose the episode, start a plan, and work on it in place.
import { useListCase } from '../../members/ListCase';
import { PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Select, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { useMemberEpisodes } from '../api';
import { Blank, LoadError, usePickLabel } from '../shared';
import { CarePlanView } from './PlanView';
import { useEpisodePlans } from './data';

export function MemberCarePlanTab({ member }: { member?: RecordRow }) {
  const memberId = member?.id;
  const { can } = useMeta(); const go = useNavigate();
  const label = usePickLabel();
  const episodes = useMemberEpisodes(memberId);
  const [episodeChoice, setEpisodeChoice] = useState<string | undefined>(); const chosen = useListCase(memberId || undefined);
  const [planChoice, setPlanChoice] = useState<string | undefined>();
  const list = episodes.data ?? [];
  const asked = episodeChoice ?? chosen ?? undefined;
  const episodeId = asked && list.some((e) => e.id === asked) ? asked : (list.find((e) => e.stage !== 'closed') ?? list[0])?.id;
  const plans = useEpisodePlans(episodeId);
  const all = plans.data?.plans ?? [];
  const planId = planChoice && all.some((p) => p.id === planChoice) ? planChoice : plans.data?.draft?.id ?? plans.data?.current?.id ?? all[0]?.id;
  const canStart = can('care_plan.create') && plans.data && !plans.data.draft && !plans.data.current;

  if (!memberId) return null;
  if (!can('care_plan.view')) return <Alert type="info" showIcon title="You don’t have access to care plans." />;
  if (episodes.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (episodes.error) return <LoadError error={episodes.error} onRetry={() => void episodes.refetch()} />;
  if (!list.length) return <Blank>No episodes</Blank>;
  return (
    <div className="cl-stack">
      <div className="cl-row-between">
        <div className="l-mid l-flex l-wrap l-g8">
          <label htmlFor="clp-episode">Episode</label>
          <Select id="clp-episode" className="clp-episode-select" value={episodeId} onChange={(v) => { setEpisodeChoice(v); setPlanChoice(undefined); }} options={list.map((e) => ({ value: e.id, label: `${String(e._name ?? e.number ?? 'Episode')} · ${e._labels?.program_id ?? 'Program'} · ${label('episode_stage', e.stage)}` }))} />
          {all.length > 1 && <Select aria-label="Version" className="clp-version-select" value={planId} onChange={setPlanChoice} options={all.map((p) => ({ value: p.id, label: `v${p.version} (${label('care_plan_status', p.status)})` }))} />}
        </div>
        {canStart && planId && <Button type="primary" icon={<PlusOutlined />} onClick={() => void go(`/care-plans/start?episode=${episodeId}`)}>Create care plan</Button>}
      </div>
      {plans.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : plans.error ? <LoadError error={plans.error} onRetry={() => void plans.refetch()} /> : !planId ? (
        <Blank action={canStart ? <Button type="primary" icon={<PlusOutlined />} onClick={() => void go(`/care-plans/start?episode=${episodeId}`)}>Create care plan</Button> : undefined}>
          <Typography.Text>No care plan</Typography.Text>
        </Blank>
      ) : (
        <>
          {plans.data?.draft && plans.data.current && planId === plans.data.current.id && <Alert type="info" showIcon title="Newer draft version exists" action={<Button size="small" onClick={() => setPlanChoice(plans.data!.draft!.id)}>Open draft</Button>} />}
          {all.find((p) => p.id === planId)?.status === 'superseded' && plans.data?.current && <Alert type="warning" showIcon title="Earlier version" action={<Button size="small" onClick={() => setPlanChoice(plans.data!.current!.id)}>Open current version</Button>} />}
          <CarePlanView key={planId} planId={planId} embedded onOpenPlan={(id) => { setPlanChoice(id || undefined); void plans.refetch(); }} />
        </>
      )}
    </div>
  );
}
