// Ask a payer about one member's coverage and read the answer.
import { ExperimentOutlined, FormOutlined, PlusOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Col, Collapse, Empty, Form, Row, Select, Skeleton, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { RecordForm } from '../../platform/RecordForm';
import { recheck, runCheck, useCheck, useEligibilityOptions, useEligibilityRefresh, useMemberHistory } from './data';
import { ManualCheckForm } from './ManualCheckForm';
import { MemberTimeline } from './MemberTimeline';
import { ResultCard } from './ResultCard';
import { coverageIsCurrent, errorText, rankLabel, ResultTextTag } from './shared';
import type { CheckResult } from './types';
import { DataTable } from '../../platform/DataTable';

export function CheckPanel({ initialMemberId, onOpenCheck }: { initialMemberId?: string | null; onOpenCheck: (id: string) => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useEligibilityRefresh();
  const options = useEligibilityOptions();
  const [memberId, setMemberId] = useState<string | null>(initialMemberId ?? null);
  const [coverageId, setCoverageId] = useState<string | null>(null);
  const [payerId, setPayerId] = useState<string | null>(null);
  const [serviceDate, setServiceDate] = useState<string | null>(null);
  const [serviceTypes, setServiceTypes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [addCoverage, setAddCoverage] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);

  const member = useRecord('member', memberId ?? undefined);
  const history = useMemberHistory(memberId);
  const today = options.data?.today ?? '';
  const date = serviceDate ?? today;
  const coverages = history.data?.coverage ?? [];
  const chosenCoverage = coverages.find((c) => c.id === coverageId) ?? null;
  const payers = options.data?.payers ?? [];
  const payer = payers.find((p) => p.id === (chosenCoverage?.payer_id ?? payerId)) ?? null;
  const types = serviceTypes ?? options.data?.settings.defaultServiceTypes ?? [];
  const canRun = can('eligibility.run');
  const memberName = String(member.data?._name ?? '');
  const coverageDefaults = useMemo(() => ({ member_id: memberId }), [memberId]);
  const coverageLabels = useMemo(() => ({ member_id: memberName }), [memberName]);

  // When the member changes, start with their first coverage that is in force on the date.
  useEffect(() => {
    if (!history.data || history.data.memberId !== memberId) return;
    const first = history.data.coverage.find((c) => coverageIsCurrent(c, date)) ?? history.data.coverage[0] ?? null;
    setCoverageId((current) => (current && history.data.coverage.some((c) => c.id === current) ? current : first?.id ?? null));
  }, [history.data, memberId, date]);

  // A check still waiting for the payer is watched until it has an answer.
  const pendingId = result?.check.status === 'pending' ? result.check.id : null;
  const live = useCheck(pendingId);
  const shown: CheckResult | null = live.data && pendingId ? { ...result!, ...live.data, taskId: live.data.check.task_id } : result;

  const show = (next: CheckResult) => {
    setResult(next);
    refresh();
    if (next.duplicate) message.info('Duplicate request. Showing the earlier response.');
    window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
  };

  const run = async () => {
    setProblem(null);
    if (!memberId) { setProblem('Member is required.'); return; }
    if (payer?.manual) { setManualOpen(true); return; }
    setBusy(true);
    try {
      show(await runCheck({ memberId, coverageId: chosenCoverage?.id ?? undefined, payerId: chosenCoverage ? undefined : payerId ?? undefined, serviceDate: date || undefined, serviceTypes: types.length ? types : undefined }));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'manual_check') setManualOpen(true);
      else setProblem(errorText(error, 'Could not run eligibility check.'));
    } finally { setBusy(false); }
  };

  const again = async () => {
    if (!result) return;
    setBusy(true);
    try { show(await recheck(result.check.id)); } catch (error) { message.error(errorText(error, 'Could not run eligibility check.')); } finally { setBusy(false); }
  };

  if (options.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (options.error) return <Alert type="error" showIcon title="Could not load eligibility settings" description={errorText(options.error, 'Try again.')} action={<Button size="small" onClick={() => void options.refetch()}>Retry</Button>} />;

  const fromLink = Boolean(initialMemberId) && memberId === initialMemberId;
  const waitingForMember = fromLink && member.isLoading;

  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={9}>
        <Card title="Check eligibility" className="elig-card">
          {!canRun && <Alert type="info" showIcon className="ss-gap-bottom" title="Your role can’t run eligibility checks" description="Ask an administrator for access." />}
          <Form layout="vertical" onFinish={() => void run()} disabled={!canRun || busy} requiredMark={false}>
            <Form.Item label="Member" required htmlFor="elig-member">
              {waitingForMember ? <Skeleton.Input active block /> : (
                <LookupInput
                  key={fromLink ? memberName || 'linked' : 'member'} id="elig-member" object="member" value={memberId ?? undefined} initialLabel={fromLink ? memberName || undefined : undefined} placeholder="Member name, Medi-Cal ID, or phone"
                  onChange={(next) => { setMemberId(next); setCoverageId(null); setPayerId(null); setResult(null); setProblem(null); }}
                />
              )}
            </Form.Item>

            {memberId && history.isLoading && <Skeleton active paragraph={{ rows: 2 }} title={false} />}
            {memberId && history.error && <Alert type="warning" showIcon className="ss-gap-bottom" title="Could not load coverage" description={errorText(history.error, 'The check uses the first coverage on file.')} />}
            {memberId && history.data && coverages.length > 0 && (
              <Form.Item label="Coverage" htmlFor="elig-coverage" extra={chosenCoverage ? <span>Last verified: {chosenCoverage.last_verified_on ? formatDate(chosenCoverage.last_verified_on) : 'Never'} <ResultTextTag text={chosenCoverage.last_verified_result} /></span> : undefined}>
                <Select
                  id="elig-coverage" value={coverageId ?? undefined} onChange={(next) => { setCoverageId(next); setResult(null); }}
                  options={coverages.map((c) => ({
                    value: c.id,
                    label: `${c.payer_name ?? 'No payer'} · ${rankLabel(c.rank)}${c.member_number_text ? ` · ID ${c.member_number_text}` : ''}${coverageIsCurrent(c, date) ? '' : ' · Not in force on date'}`,
                  }))}
                />
              </Form.Item>
            )}
            {memberId && history.data && coverages.length === 0 && (
              <>
                <Alert
                  type="warning" showIcon className="ss-gap-bottom" title="No coverage on file"
                  description="Add coverage, or select a payer to check with the Medi-Cal ID."
                  action={can('coverage.create') ? <Button size="small" icon={<PlusOutlined />} onClick={() => setAddCoverage(true)}>Add coverage</Button> : undefined}
                />
                <Form.Item label="Payer" htmlFor="elig-payer">
                  <Select
                    id="elig-payer" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Select payer" value={payerId ?? undefined} onChange={(next) => setPayerId(next ?? null)}
                    options={payers.map((p) => ({ value: p.id, label: p.name }))}
                  />
                </Form.Item>
              </>
            )}

            <Row gutter={12}>
              <Col xs={24}>
                <Form.Item label="Date of service" htmlFor="elig-date"><DateInput id="elig-date" value={date || undefined} onChange={(next) => setServiceDate(next)} /></Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item label="Service type" htmlFor="elig-types">
                  <Select
                    id="elig-types" mode="multiple" maxCount={20} showSearch={{ optionFilterProp: 'label' }} placeholder="Health benefit plan coverage"
                    value={types} onChange={(next) => setServiceTypes(next)}
                    options={(options.data?.serviceTypes ?? []).map((t) => ({ value: t.value, label: t.label }))}
                  />
                </Form.Item>
              </Col>
            </Row>

            {payer?.manual && (
              <Alert type="info" showIcon className="ss-gap-bottom" title={`${payer.name} requires a manual check`} description="Look up the member with the payer, then record the result." />
            )}
            {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} role="alert" />}
            <Button type="primary" htmlType="submit" block size="large" loading={busy} disabled={!canRun || !memberId} icon={payer?.manual ? <FormOutlined /> : <SafetyCertificateOutlined />}>
              {payer?.manual ? 'Record manual check' : busy ? 'Checking…' : 'Check eligibility'}
            </Button>
          </Form>
        </Card>

        {options.data?.simulator && (
          <Alert
            type="warning" showIcon icon={<ExperimentOutlined />} className="ss-gap-top" title="Simulated responses"
            description={
              <div className="elig-stack">
                <span>{options.data.simulator.notice}</span>
                <Collapse
                  size="small" ghost className="elig-sim-guide"
                  items={[{
                    key: 'guide', label: 'Test member scenarios',
                    children: (
                      <DataTable opens={null}
                        size="small" pagination={false} rowKey="scenario" dataSource={options.data.simulator.guide} scroll={{ x: 'max-content' }}
                        columns={[{ title: 'Result', dataIndex: 'label' }, { title: 'Member ID suffix', dataIndex: 'memberIdEnding' }, { title: 'Last name contains', dataIndex: 'lastNameContains' }]}
                      />
                    ),
                  }]}
                />
              </div>
            }
          />
        )}
      </Col>

      <Col xs={24} xl={15}>
        <div ref={resultRef}>
          {shown ? (
            <Card className="elig-card"><ResultCard data={shown} onRecheck={() => void again()} rechecking={busy} onOpenCheck={onOpenCheck} /></Card>
          ) : (
            <Card className="elig-card elig-placeholder">
              {busy ? <Skeleton active paragraph={{ rows: 6 }} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No eligibility result" />}
            </Card>
          )}
        </div>
        {memberId && can('eligibility_check.view') && (
          <Card title="Check history" className="elig-card ss-gap-top" size="small">
            <MemberTimeline memberId={memberId} currentId={shown?.check.id} onOpen={onOpenCheck} limit={8} />
            {(history.data?.checks.length ?? 0) > 8 && <Typography.Text type="secondary">Showing latest 8 · See History for all</Typography.Text>}
          </Card>
        )}
      </Col>

      {memberId && (
        <ManualCheckForm
          open={manualOpen} onClose={() => setManualOpen(false)} memberId={memberId} memberName={memberName} coverageId={chosenCoverage?.id} payer={payer} serviceDate={date}
          onSaved={(saved) => show(saved)}
        />
      )}
      {memberId && <RecordForm object="coverage" open={addCoverage} onClose={() => setAddCoverage(false)} defaults={coverageDefaults} defaultLabels={coverageLabels} onSaved={() => refresh()} />}
    </Row>
  );
}
