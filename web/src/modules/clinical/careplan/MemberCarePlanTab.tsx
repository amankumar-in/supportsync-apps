// The care plan tab of the member chart: choose the episode, start a plan, and work on it in place.
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, InputNumber, Modal, Select, Skeleton, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput } from '../../../platform/FieldInput';
import { cPost, errorText, useClinicalSettings, useMemberEpisodes, useRefreshClinical } from '../api';
import { Blank, LoadError, usePickLabel } from '../shared';
import { CarePlanView } from './PlanView';
import { queryRows, useEpisodePlans, type PlanView } from './data';
import { getAssessmentSource } from '../../planforms/api';

function StartPlan({ open, onClose, memberId, episodeId, onStarted }: { open: boolean; onClose: () => void; memberId: string; episodeId: string; onStarted: (id: string) => void }) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const settings = useClinicalSettings();
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const needs = settings.data?.settings.carePlanRequiresAssessment !== false;
  const assessments = useQuery({
    queryKey: ['records', 'form_response', 'signed-assessments', memberId], enabled: open,
    queryFn: () => queryRows<RecordRow>('form_response', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'category', op: 'eq', value: 'assessment' }, { field: 'status', op: 'in', value: ['signed', 'amended'] }], sort: [{ field: 'signed_at', dir: 'desc' }], pageSize: 50 }),
  });
  const usable = (assessments.data ?? []).filter((a) => !a.episode_id || a.episode_id === episodeId);
  // Where the plan has its own assessment form, that form (final, with its signed copy) is the assessment the care plan is based on.
  const source = useQuery({ queryKey: ['assessment-source', 'episode', episodeId], queryFn: () => getAssessmentSource({ episodeId }), enabled: open && Boolean(episodeId) });
  const planForm = source.data?.source === 'plan';
  const planDone = planForm ? source.data?.done ?? null : null;
  useEffect(() => { if (open) { form.resetFields(); setRefused(null); form.setFieldsValue({ reviewCycleMonths: settings.data?.settings.carePlanReviewMonths ?? 6 }); } }, [open, form, settings.data]);
  useEffect(() => { if (open && usable[0] && !form.getFieldValue('assessmentId')) form.setFieldValue('assessmentId', usable[0].id); }, [open, usable, form]);
  const start = async () => {
    const values = await form.validateFields();
    setSaving(true); setRefused(null);
    try {
      const view = await cPost<PlanView>('/care-plans', { episodeId, assessmentId: values.assessmentId ?? null, ...(values.startDate ? { startDate: values.startDate } : {}), ...(values.reviewCycleMonths ? { reviewCycleMonths: values.reviewCycleMonths } : {}) });
      message.success(`Care plan ${view.plan.number} started`); onStarted(view.plan.id); onClose();
    } catch (e) { setRefused(errorText(e)); } finally { setSaving(false); }
  };
  const blocked = needs && (planForm ? source.isSuccess && !planDone : assessments.isSuccess && source.isSuccess && !usable.length);
  return (
    <Modal open={open} onCancel={onClose} title="Start a care plan" okText="Start the plan" confirmLoading={saving} okButtonProps={{ disabled: blocked }} onOk={() => void start()} destroyOnHidden>
      {refused && <Alert className="ss-gap-bottom" type="error" showIcon title={refused} action={<Link to={`/forms?member=${memberId}`}><Button size="small">Start the assessment</Button></Link>} />}
      {blocked && !planForm && <Alert className="ss-gap-bottom" type="warning" showIcon title="A care plan needs a signed assessment first" description="Complete and sign the member’s assessment, then come back to start the plan." action={<Link to={`/forms?member=${memberId}`}><Button size="small" type="primary">Start the assessment</Button></Link>} />}
      {blocked && planForm && <Alert className="ss-gap-bottom" type="warning" showIcon title={`A care plan needs ${source.data?.planName ?? 'the plan'}’s assessment form first`} description="Complete the plan’s own assessment form, have it reviewed and finalize it with the signed copy. Then come back to start the care plan." action={<Link to={`/plan-forms/for?episode=${episodeId}&kind=assessment`}><Button size="small" type="primary">Open the form</Button></Link>} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        {planForm ? (
          <Form.Item label="Based on this assessment" required>
            {planDone ? <Typography.Text>{source.data?.planName ?? 'The plan'}’s assessment form, <Link to={`/plan-forms/${planDone.id}`}>{planDone.number}</Link> (final)</Typography.Text> : <Typography.Text type="secondary">Not final yet</Typography.Text>}
          </Form.Item>
        ) : (
          <Form.Item name="assessmentId" label="Based on this signed assessment" rules={needs ? [{ required: true, message: 'Choose the assessment.' }] : []} extra={needs ? undefined : 'Your agency does not require an assessment before a plan.'}>
          <Select allowClear loading={assessments.isLoading} placeholder={usable.length ? 'Choose' : 'No signed assessment yet'} options={usable.map((a) => ({ value: a.id, label: `${String(a._name ?? 'Assessment')} · signed ${formatDate(a.signed_at)}` }))} />
        </Form.Item>
        )}
        <div className="clp-form-grid">
          <Form.Item name="startDate" label="Plan start" extra="Empty means today."><DateInput /></Form.Item>
          <Form.Item name="reviewCycleMonths" label="Review every (months)" extra={settings.data && !settings.data.info.carePlanReviewMonths?.confirmed ? 'Your agency’s own choice, not a confirmed plan rule.' : undefined}><InputNumber min={1} max={36} className="ss-full" /></Form.Item>
        </div>
      </Form>
    </Modal>
  );
}

export function MemberCarePlanTab({ member }: { member?: RecordRow }) {
  const memberId = member?.id;
  const { can } = useMeta();
  const label = usePickLabel();
  const refresh = useRefreshClinical();
  const episodes = useMemberEpisodes(memberId);
  const [episodeChoice, setEpisodeChoice] = useState<string | undefined>();
  const [planChoice, setPlanChoice] = useState<string | undefined>();
  const [startOpen, setStartOpen] = useState(false);
  const list = episodes.data ?? [];
  const episodeId = episodeChoice && list.some((e) => e.id === episodeChoice) ? episodeChoice : (list.find((e) => e.stage !== 'closed') ?? list[0])?.id;
  const plans = useEpisodePlans(episodeId);
  const all = plans.data?.plans ?? [];
  const planId = planChoice && all.some((p) => p.id === planChoice) ? planChoice : plans.data?.draft?.id ?? plans.data?.current?.id ?? all[0]?.id;
  const canStart = can('care_plan.create') && plans.data && !plans.data.draft && !plans.data.current;

  if (!memberId) return null;
  if (!can('care_plan.view')) return <Alert type="info" showIcon title="Your role does not include care plans." />;
  if (episodes.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (episodes.error) return <LoadError error={episodes.error} onRetry={() => void episodes.refetch()} />;
  if (!list.length) return <Blank>This member has no episode yet. A care plan belongs to an episode of care.</Blank>;
  return (
    <div className="cl-stack">
      <div className="cl-row-between">
        <div className="cl-row">
          <label htmlFor="clp-episode">Episode</label>
          <Select id="clp-episode" className="clp-episode-select" value={episodeId} onChange={(v) => { setEpisodeChoice(v); setPlanChoice(undefined); }} options={list.map((e) => ({ value: e.id, label: `${String(e._name ?? e.number ?? 'Episode')} · ${e._labels?.program_id ?? 'Program'} · ${label('episode_stage', e.stage)}` }))} />
          {all.length > 1 && <Select aria-label="Plan version" className="clp-version-select" value={planId} onChange={setPlanChoice} options={all.map((p) => ({ value: p.id, label: `Version ${p.version} (${label('care_plan_status', p.status)})` }))} />}
        </div>
        {canStart && <Button type="primary" icon={<PlusOutlined />} onClick={() => setStartOpen(true)}>Start a care plan</Button>}
      </div>
      {plans.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : plans.error ? <LoadError error={plans.error} onRetry={() => void plans.refetch()} /> : !planId ? (
        <Blank action={canStart ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setStartOpen(true)}>Start a care plan</Button> : undefined}>
          <Typography.Text>No care plan for this episode yet.</Typography.Text>
        </Blank>
      ) : (
        <>
          {plans.data?.draft && plans.data.current && planId === plans.data.current.id && <Alert type="info" showIcon title="A newer version is being written" action={<Button size="small" onClick={() => setPlanChoice(plans.data!.draft!.id)}>Open it</Button>} />}
          {all.find((p) => p.id === planId)?.status === 'superseded' && plans.data?.current && <Alert type="warning" showIcon title="You are looking at an earlier version" action={<Button size="small" onClick={() => setPlanChoice(plans.data!.current!.id)}>Open the current version</Button>} />}
          <CarePlanView key={planId} planId={planId} embedded onOpenPlan={(id) => { setPlanChoice(id || undefined); void plans.refetch(); }} />
        </>
      )}
      {episodeId && <StartPlan open={startOpen} onClose={() => setStartOpen(false)} memberId={memberId} episodeId={episodeId} onStarted={(id) => { setPlanChoice(id); refresh(); void plans.refetch(); }} />}
    </div>
  );
}
