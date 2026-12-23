// On a member's page: a warning when coverage is not verified this month or was not active, and a
// "Coverage" tab with each coverage, a Check now button, and the history of checks.
import { EditOutlined, FormOutlined, PlusOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Descriptions, Empty, Form, Input, Modal, Skeleton, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { act } from '../cards/data';
import { Kinds } from './Changes';
import { CheckDrawer } from './CheckDrawer';
import { runCheck, useEligibilityOptions, useEligibilityRefresh, useMemberHistory } from './data';
import { ManualCheckForm } from './ManualCheckForm';
import { MemberTimeline } from './MemberTimeline';
import { coverageIsCurrent, errorText, rankLabel, resultIsActive, ResultTextTag } from './shared';
import type { CoverageRow } from './types';
import { useSearchParams } from 'react-router';
import { CardThumbs } from '../cards/CardThumbs';
import { useMemberCards, useOpenScans } from '../cards/data';
import { ScanCard, type CardResult } from '../cards/ScanCard';
import { ScanCardButton } from '../cards/ScanCardButton';

/** Runs a check for one coverage and shows the answer in a side panel (or the by-hand form for payers checked by hand). */
function useCoverageCheck(memberId: string, memberName: string) {
  const { message } = App.useApp();
  const options = useEligibilityOptions();
  const refresh = useEligibilityRefresh();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openCheck, setOpenCheck] = useState<string | null>(null);
  const [manual, setManual] = useState<CoverageRow | null>(null);
  const payerOf = (coverage: CoverageRow | null) => options.data?.payers.find((p) => p.id === coverage?.payer_id) ?? null;

  const check = async (coverage: CoverageRow) => {
    if (payerOf(coverage)?.manual) { setManual(coverage); return; }
    setBusyId(coverage.id);
    try {
      const result = await runCheck({ memberId, coverageId: coverage.id });
      refresh();
      setOpenCheck(result.check.id);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'manual_check') setManual(coverage);
      else message.error(errorText(error, 'Could not run eligibility check.'));
    } finally { setBusyId(null); }
  };

  const portal: ReactNode = (
    <>
      <CheckDrawer checkId={openCheck} onClose={() => setOpenCheck(null)} onOpenCheck={setOpenCheck} />
      <ManualCheckForm
        open={Boolean(manual)} onClose={() => setManual(null)} memberId={memberId} memberName={memberName} coverageId={manual?.id} payer={payerOf(manual)} serviceDate={options.data?.today}
        onSaved={(saved) => setOpenCheck(saved.check.id)}
      />
    </>
  );
  return { check, busyId, portal, open: setOpenCheck, payerOf, today: options.data?.today ?? '' };
}

const coverageName = (coverage: CoverageRow) => coverage.payer_name ?? coverage.plan_name ?? 'this payer';

export function CoverageBanner({ member }: { member: RecordRow }) {
  const { can } = useMeta();
  const history = useMemberHistory(member.id);
  const runner = useCoverageCheck(member.id, String(member._name ?? ''));
  if (!history.data || !runner.today) return null;
  const canRun = can('eligibility.run');
  const all = history.data.coverage;
  const current = all.filter((c) => coverageIsCurrent(c, runner.today));
  const month = runner.today.slice(0, 7);
  const deciding = new Set(history.data.changes.map((c) => String(c.coverage_id)));
  const notActive = current.filter((c) => !deciding.has(c.id) && c.last_verified_result && !resultIsActive(c.last_verified_result));
  const stale = current.filter((c) => !notActive.includes(c) && (!c.last_verified_on || c.last_verified_on.slice(0, 7) < month));
  const button = (coverage: CoverageRow, label: string) => (canRun ? <Button size="small" icon={<SafetyCertificateOutlined />} loading={runner.busyId === coverage.id} onClick={() => void runner.check(coverage)}>{label}</Button> : null);

  const banners: ReactNode[] = [];
  for (const change of history.data.changes) banners.push(
    <Alert key={change.id} type={change.urgent ? 'error' : 'warning'} showIcon className="ss-gap-bottom" title={<>Coverage change to decide <Kinds value={change.kinds} /></>} description={String(change.summary ?? '').split('\n')[0]}
      action={<Link to={`/eligibility/changes/${change.id}`}><Button size="small">Decide</Button></Link>} />,
  );
  for (const coverage of current.filter((c) => c.qmb_from && (!c.qmb_to || c.qmb_to >= runner.today))) banners.push(<Alert key={`qmb-${coverage.id}`} type="info" showIcon className="ss-gap-bottom" title="Qualified Medicare Beneficiary: do not bill the member for Medicare cost sharing." />);
  for (const coverage of notActive) {
    banners.push(
      <Alert
        key={`bad-${coverage.id}`} type="error" showIcon className="ss-gap-bottom"
        title={`${coverageName(coverage)} coverage: “${coverage.last_verified_result}” at last check`}
        description={`Checked ${formatDate(coverage.last_verified_on)} · Claims may be denied`}
        action={<span className="elig-banner-actions">{coverage.last_check_id && <Button size="small" type="link" onClick={() => runner.open(coverage.last_check_id)}>View check</Button>}{button(coverage, 'Recheck')}</span>}
      />,
    );
  }
  // Nothing is left to verify for the months to come once the member has died.
  for (const coverage of member.status === 'deceased' ? [] : stale) {
    banners.push(
      <Alert
        key={`stale-${coverage.id}`} type="warning" showIcon className="ss-gap-bottom"
        title={`${coverageName(coverage)} coverage not verified this month`}
        description={coverage.last_verified_on ? `Last verified ${formatDate(coverage.last_verified_on)}` : 'Never verified'}
        action={button(coverage, 'Check eligibility')}
      />,
    );
  }
  if (!current.length && member.status === 'active') {
    banners.push(
      <Alert
        key="none" type="warning" showIcon className="ss-gap-bottom"
        title={all.length ? 'No coverage in force today' : 'No coverage on file'}
        action={<Link to={`/o/member/${member.id}?tab=eligibility`}><Button size="small">Add coverage</Button></Link>}
      />,
    );
  }
  if (!banners.length) return null;
  return <>{banners}{runner.portal}</>;
}

/** What a payer confirmed is shown with its source and date. */
function details(c: CoverageRow) {
  const line = (key: string, label: string, value: ReactNode, field = key) => { if (value === null || value === undefined || value === '') return []; const fact = c.payer_facts?.[field]; return [{ key, label, children: fact ? <Tooltip title={`${fact.source}, ${formatDate(fact.on)}`}><span className="elig-sourced">{value}</span></Tooltip> : value }]; };
  const money = (v: number | null | undefined) => (v === null || v === undefined ? null : formatMoney(v)); const range = (a?: string | null, b?: string | null) => (a ? `${formatDate(a)} to ${formatDate(b) || 'no end date'}` : null);
  return [
    ...line('aid', 'Aid code', c.aid_code, 'aid_code'), ...line('mcp', 'Managed care plan', c.managed_care_plan, 'managed_care_plan'), ...line('soc', 'Share of cost', c.share_of_cost ? money(c.share_of_cost) : null, 'share_of_cost'), ...line('state', 'State eligibility verified', formatDate(c.state_verified_on)), ...line('enrolled', 'Plan enrollment verified', formatDate(c.plan_verified_on)),
    ...line('a', 'Medicare Part A', range(c.part_a_start, c.part_a_end), 'part_a_start'), ...line('b', 'Medicare Part B', range(c.part_b_start, c.part_b_end), 'part_b_start'), ...line('ma', 'Medicare Advantage', [c.advantage_plan, c.advantage_contract].filter(Boolean).join(', '), 'advantage_plan'), ...line('d', 'Part D plan', c.part_d_plan, 'part_d_plan'), ...line('qmb', 'QMB', range(c.qmb_from, c.qmb_to), 'qmb_from'), ...line('msp', 'Primary payer', c.medicare_secondary ? 'Another payer is primary to Medicare' : null),
    ...(c.no_copay ? line('copay', 'Copay', 'No copay') : line('copay', 'Copay', money(c.copay))), ...line('ded', 'Deductible', money(c.deductible), 'deductible'), ...line('coins', 'Coinsurance', c.coinsurance_pct === null || c.coinsurance_pct === undefined ? null : `${c.coinsurance_pct}%`, 'coinsurance_pct'),
  ];
}

function ReportChange({ coverage, onClose, onSaved }: { coverage: CoverageRow; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const save = async (v: { said: string; new_plan?: string }) => { setBusy(true); try { await act('report_coverage_change', { coverage_id: coverage.id, ...v }); void message.success('Recorded. A task asks for an eligibility check.'); onSaved(); onClose(); } catch (e) { void message.error(errorText(e, 'Not saved.')); } finally { setBusy(false); } };
  return (
    <Modal open title="Member reported a change" okText="Save" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={(v) => void save(v as { said: string; new_plan?: string })}>
        <Form.Item name="said" label="What the member said" rules={[{ required: true, message: 'What the member said is required.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        <Form.Item name="new_plan" label="Plan they named"><Input maxLength={200} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function MemberCoverageTab({ member }: { member: RecordRow }) {
  const { can } = useMeta();
  const refresh = useEligibilityRefresh();
  const memberName = String(member._name ?? '');
  const history = useMemberHistory(member.id);
  const runner = useCoverageCheck(member.id, memberName);
  const [adding, setAdding] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const editing = useRecord('coverage', editId ?? undefined);
  const defaults = useMemo(() => ({ member_id: member.id }), [member.id]);
  const labels = useMemo(() => ({ member_id: memberName }), [memberName]);
  const canRun = can('eligibility.run');
  const cards = useMemberCards(member.id, can('coverage.view'));
  const waiting = useOpenScans(member.id, can('coverage.view'));
  const [params, setParams] = useSearchParams();
  const reviewing = params.get('card');
  const review = (id: string | null) => { const next = new URLSearchParams(params); if (id) next.set('card', id); else next.delete('card'); setParams(next, { replace: true }); };
  const [scanned, setScanned] = useState<string | null>(null);
  const [reporting, setReporting] = useState<CoverageRow | null>(null);
  const cardSaved = (r: CardResult) => { refresh(); if (reviewing) review(null); setScanned(r.checkEligibility ? r.coverageId : null); };

  if (!can('eligibility_check.view')) return <Alert type="info" showIcon title="Your role can’t see eligibility checks" description="Ask an administrator for access." />;
  if (history.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (history.error || !history.data) return <Alert type="error" showIcon title="Could not load coverage" description={errorText(history.error, 'Try again.')} action={<Button size="small" onClick={() => void history.refetch()}>Retry</Button>} />;

  const month = runner.today.slice(0, 7);
  return (
    <div className="elig-stack">
      <div className="elig-tab-head">
        <Typography.Title level={5} className="elig-section-title">Coverage</Typography.Title>
        <span className="ss-toolbar-spacer" />
        <Link to={`/eligibility?member=${member.id}`}>Eligibility</Link>
        <ScanCardButton kind="insurance" memberId={member.id} onSaved={cardSaved} />
        {can('coverage.create') && <Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add coverage</Button>}
      </div>
      {(waiting.data?.scans ?? []).filter((s) => s.kind === 'insurance').map((s) => (
        <Alert key={s.id} type="info" showIcon title={s.source === 'member_app' ? `Insurance card sent in the member website, ${formatDate(s.taken_at)}` : `Insurance card photo not reviewed, ${formatDate(s.taken_at)}`} action={<Button size="small" type="primary" onClick={() => review(s.id)}>Review card</Button>} />
      ))}
      {scanned && canRun && history.data.coverage.some((c) => c.id === scanned) && (
        <Alert type="info" showIcon closable={{ onClose: () => setScanned(null) }} title="Insurance card saved. Coverage is not verified until eligibility is checked." action={<Button size="small" type="primary" loading={runner.busyId === scanned} onClick={() => { void runner.check(history.data!.coverage.find((c) => c.id === scanned)!).then(() => setScanned(null)); }}>Check eligibility</Button>} />
      )}
      {reviewing && <ScanCard key={reviewing} kind="insurance" memberId={member.id} scanId={reviewing} onClose={() => review(null)} onSaved={cardSaved} />}
      {!history.data.coverage.length && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No coverage on file">
          {can('coverage.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add coverage</Button>}
        </Empty>
      )}
      {history.data.warnings.map((w) => <Alert key={w.key} type="warning" showIcon title={w.message} />)}
      <div className="elig-coverage-grid">
        {history.data.coverage.map((coverage) => {
          const current = coverageIsCurrent(coverage, runner.today);
          const fresh = Boolean(coverage.last_verified_on && coverage.last_verified_on.slice(0, 7) >= month);
          const payer = runner.payerOf(coverage);
          return (
            <Card
              key={coverage.id} size="small" className={`elig-coverage${current ? '' : ' elig-coverage-old'}`}
              title={<span className="elig-coverage-title">{coverage.payer_name ?? 'No payer'} <Tag variant="filled">{rankLabel(coverage.rank)}</Tag>{!current && <Tag variant="filled">Not in force</Tag>}</span>}
              extra={can('coverage.edit') ? <Button type="text" size="small" icon={<EditOutlined />} aria-label={`Edit coverage with ${coverageName(coverage)}`} onClick={() => setEditId(coverage.id)}>Edit</Button> : undefined}
            >
              <Descriptions
                size="small" colon={false} column={1}
                items={[
                  ...(coverage.plan_name ? [{ key: 'plan', label: 'Plan', children: coverage.plan_name }] : []),
                  { key: 'id', label: 'Member ID', children: coverage.member_number_text || <Typography.Text type="warning">Missing</Typography.Text> },
                  ...(coverage.group_number ? [{ key: 'group', label: 'Group number', children: coverage.group_number }] : []),
                  { key: 'dates', label: 'Coverage dates', children: `${formatDate(coverage.effective_date) || '—'} – ${formatDate(coverage.end_date) || 'No end date'}` },
                  ...details(coverage),
                  {
                    key: 'verified', label: 'Last verified',
                    children: (
                      <span className="elig-verified">
                        {coverage.last_verified_on ? formatDate(coverage.last_verified_on) : 'Never'} <ResultTextTag text={coverage.last_verified_result} />
                        {coverage.imported_unverified && <Tag color="orange" variant="filled">Imported, not verified</Tag>}{current && !fresh && <Tag color="orange" variant="filled">Not verified this month</Tag>}
                      </span>
                    ),
                  },
                ]}
              />
              {(() => { const card = cards.data?.cards.find((x) => x.coverage_id === coverage.id); return card ? <CardThumbs card={card} /> : null; })()}
              <div className="elig-coverage-actions">
                {canRun && (
                  <Button type={current && !fresh ? 'primary' : 'default'} icon={payer?.manual ? <FormOutlined /> : <SafetyCertificateOutlined />} loading={runner.busyId === coverage.id} onClick={() => void runner.check(coverage)}>
                    {payer?.manual ? 'Record manual check' : 'Check eligibility'}
                  </Button>
                )}
                {can('coverage.edit') && current && <Button type="link" onClick={() => setReporting(coverage)}>Member reported a change</Button>}
                {coverage.last_check_id && <Button type="link" onClick={() => runner.open(coverage.last_check_id)}>View last check</Button>}
              </div>
            </Card>
          );
        })}
      </div>
      <Typography.Title level={5} className="elig-section-title">Check history</Typography.Title>
      <MemberTimeline memberId={member.id} onOpen={runner.open} />
      {runner.portal}
      {reporting && <ReportChange coverage={reporting} onClose={() => setReporting(null)} onSaved={refresh} />}
      <RecordForm object="coverage" open={adding} onClose={() => setAdding(false)} defaults={defaults} defaultLabels={labels} onSaved={() => refresh()} />
      <RecordForm object="coverage" open={Boolean(editId) && Boolean(editing.data)} record={editing.data} onClose={() => setEditId(null)} onSaved={() => refresh()} />
    </div>
  );
}
