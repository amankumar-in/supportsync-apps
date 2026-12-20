// Ask a payer about one member's coverage and read the answer.
import { ExperimentOutlined, FormOutlined, PlusOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Col, Collapse, Empty, Form, Row, Select, Skeleton, Table, Typography } from 'antd';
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
    if (next.duplicate) message.info('This question was just asked. Showing that answer.');
    window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
  };

  const run = async () => {
    setProblem(null);
    if (!memberId) { setProblem('Choose a member first.'); return; }
    if (payer?.manual) { setManualOpen(true); return; }
    setBusy(true);
    try {
      show(await runCheck({ memberId, coverageId: chosenCoverage?.id ?? undefined, payerId: chosenCoverage ? undefined : payerId ?? undefined, serviceDate: date || undefined, serviceTypes: types.length ? types : undefined }));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'manual_check') setManualOpen(true);
      else setProblem(errorText(error, 'Could not run the check.'));
    } finally { setBusy(false); }
  };

  const again = async () => {
    if (!result) return;
    setBusy(true);
    try { show(await recheck(result.check.id)); } catch (error) { message.error(errorText(error, 'Could not run the check.')); } finally { setBusy(false); }
  };

  if (options.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (options.error) return <Alert type="error" showIcon title="Could not load the eligibility settings" description={errorText(options.error, 'Please try again.')} action={<Button size="small" onClick={() => void options.refetch()}>Try again</Button>} />;

  const fromLink = Boolean(initialMemberId) && memberId === initialMemberId;
  const waitingForMember = fromLink && member.isLoading;

  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={9}>
        <Card title="Check coverage" className="elig-card">
          {!canRun && <Alert type="info" showIcon className="ss-gap-bottom" title="Your role can read eligibility checks but cannot run them" description="Ask your agency administrator if you need to run checks." />}
          <Form layout="vertical" onFinish={() => void run()} disabled={!canRun || busy} requiredMark={false}>
            <Form.Item label="Member" required htmlFor="elig-member" extra="Search by name, Medi-Cal ID or phone.">
              {waitingForMember ? <Skeleton.Input active block /> : (
                <LookupInput
                  key={fromLink ? memberName || 'linked' : 'member'} id="elig-member" object="member" value={memberId ?? undefined} initialLabel={fromLink ? memberName || undefined : undefined} placeholder="Search members"
                  onChange={(next) => { setMemberId(next); setCoverageId(null); setPayerId(null); setResult(null); setProblem(null); }}
                />
              )}
            </Form.Item>

            {memberId && history.isLoading && <Skeleton active paragraph={{ rows: 2 }} title={false} />}
            {memberId && history.error && <Alert type="warning" showIcon className="ss-gap-bottom" title="Could not load this member’s coverage" description={errorText(history.error, 'You can still run the check; the member’s first coverage will be used.')} />}
            {memberId && history.data && coverages.length > 0 && (
              <Form.Item label="Coverage to check" htmlFor="elig-coverage" extra={chosenCoverage ? <span>Last verified: {chosenCoverage.last_verified_on ? formatDate(chosenCoverage.last_verified_on) : 'never'} <ResultTextTag text={chosenCoverage.last_verified_result} /></span> : undefined}>
                <Select
                  id="elig-coverage" value={coverageId ?? undefined} onChange={(next) => { setCoverageId(next); setResult(null); }}
                  options={coverages.map((c) => ({
                    value: c.id,
                    label: `${c.payer_name ?? 'Payer not set'} · ${rankLabel(c.rank)}${c.member_number_text ? ` · ID ${c.member_number_text}` : ''}${coverageIsCurrent(c, date) ? '' : ' · not in force on this date'}`,
                  }))}
                />
              </Form.Item>
            )}
            {memberId && history.data && coverages.length === 0 && (
              <>
                <Alert
                  type="warning" showIcon className="ss-gap-bottom" title="No coverage is saved for this member"
                  description="Add their coverage so checks are saved against it, or choose a payer below to ask using the member’s Medi-Cal ID."
                  action={can('coverage.create') ? <Button size="small" icon={<PlusOutlined />} onClick={() => setAddCoverage(true)}>Add coverage</Button> : undefined}
                />
                <Form.Item label="Payer to ask" htmlFor="elig-payer">
                  <Select
                    id="elig-payer" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a payer" value={payerId ?? undefined} onChange={(next) => setPayerId(next ?? null)}
                    options={payers.map((p) => ({ value: p.id, label: p.name }))}
                  />
                </Form.Item>
              </>
            )}

            <Row gutter={12}>
              <Col xs={24} sm={10}>
                <Form.Item label="Date of service" htmlFor="elig-date"><DateInput id="elig-date" value={date || undefined} onChange={(next) => setServiceDate(next)} /></Form.Item>
              </Col>
              <Col xs={24} sm={14}>
                <Form.Item label="Kind of service" htmlFor="elig-types" tooltip="What you want the payer to tell you about. “Health benefit plan coverage” asks the general question.">
                  <Select
                    id="elig-types" mode="multiple" maxCount={20} maxTagCount="responsive" showSearch={{ optionFilterProp: 'label' }} placeholder="Health benefit plan coverage"
                    value={types} onChange={(next) => setServiceTypes(next)}
                    options={(options.data?.serviceTypes ?? []).map((t) => ({ value: t.value, label: t.label }))}
                  />
                </Form.Item>
              </Col>
            </Row>

            {payer?.manual && (
              <Alert type="info" showIcon className="ss-gap-bottom" title={`${payer.name} is checked by hand`} description="Look the member up with the payer, then record what you saw." />
            )}
            {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} role="alert" />}
            <Button type="primary" htmlType="submit" block size="large" loading={busy} disabled={!canRun || !memberId} icon={payer?.manual ? <FormOutlined /> : <SafetyCertificateOutlined />}>
              {payer?.manual ? 'Record a check made by hand' : busy ? 'Asking the payer…' : 'Check coverage'}
            </Button>
          </Form>
        </Card>

        {options.data?.simulator && (
          <Alert
            type="warning" showIcon icon={<ExperimentOutlined />} className="ss-gap-top" title="Checks are answered by the simulator"
            description={
              <div className="elig-stack">
                <span>{options.data.simulator.notice}</span>
                <Collapse
                  size="small" ghost className="elig-sim-guide"
                  items={[{
                    key: 'guide', label: 'Which test member gives which answer',
                    children: (
                      <Table
                        size="small" pagination={false} rowKey="scenario" dataSource={options.data.simulator.guide} scroll={{ x: 'max-content' }}
                        columns={[{ title: 'Answer', dataIndex: 'label' }, { title: 'Member ID ends in', dataIndex: 'memberIdEnding' }, { title: 'Or last name contains', dataIndex: 'lastNameContains' }]}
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
              {busy ? <Skeleton active paragraph={{ rows: 6 }} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span>Choose a member and select <strong>Check coverage</strong>.<br />The payer’s answer appears here in plain words.</span>} />}
            </Card>
          )}
        </div>
        {memberId && can('eligibility_check.view') && (
          <Card title="Earlier checks for this member" className="elig-card ss-gap-top" size="small">
            <MemberTimeline memberId={memberId} currentId={shown?.check.id} onOpen={onOpenCheck} limit={8} />
            {(history.data?.checks.length ?? 0) > 8 && <Typography.Text type="secondary">Showing the latest 8. Open History to see them all.</Typography.Text>}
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
