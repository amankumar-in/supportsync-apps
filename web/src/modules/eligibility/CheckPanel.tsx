// Ask a payer about one member's coverage and read the answer. The question stands on top, the answer under it, earlier checks at the right.
// Precedent: Availity's eligibility inquiry (choose the member and the date, everything else is filled in).
import { useEffect, useMemo, useRef, useState } from 'react';
import { App, Button, Form, Select, Skeleton } from 'antd';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { RecordForm } from '../../platform/RecordForm';
import { searchBox } from '../../ui/Choose';
import { Columns, Fold, Folds, Nothing, Notice, Side } from '../../ui/Page';
import { recheck, runCheck, useCheck, useEligibilityOptions, useEligibilityRefresh, useMemberHistory } from './data';
import { ManualCheckForm, refusalOf, type Refusal } from './ManualCheckForm';
import { MemberTimeline } from './MemberTimeline';
import { CoveredOn } from './Questions';
import { ResultCard } from './ResultCard';
import { coverageIsCurrent, errorText, rankLabel } from './shared';
import type { CheckResult } from './types';
import { DataTable } from '../../platform/DataTable';
import { AskAdmin } from '../../platform/denied';

export function CheckPanel({ initialMemberId, initialDate, onOpenCheck }: { initialMemberId?: string | null; /** The day of service the check is asked for (a charge on hold for it). */ initialDate?: string | null; onOpenCheck: (id: string) => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useEligibilityRefresh(); const options = useEligibilityOptions();
  const [memberId, setMemberId] = useState<string | null>(initialMemberId ?? null); const [coverageId, setCoverageId] = useState<string | null>(null); const [payerId, setPayerId] = useState<string | null>(null); const [serviceDate, setServiceDate] = useState<string | null>(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : null); const [through, setThrough] = useState<string | null>(null); const [serviceTypes, setServiceTypes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [result, setResult] = useState<CheckResult | null>(null); const [manualOpen, setManualOpen] = useState(false); const [refusal, setRefusal] = useState<Refusal | null>(null); const [addCoverage, setAddCoverage] = useState(false); const resultRef = useRef<HTMLDivElement>(null);
  const member = useRecord('member', memberId ?? undefined); const history = useMemberHistory(memberId); const date = serviceDate ?? options.data?.today ?? ''; const coverages = history.data?.coverage ?? []; const chosen = coverages.find((c) => c.id === coverageId) ?? null;
  const payers = options.data?.payers ?? []; const payer = payers.find((p) => p.id === (chosen?.payer_id ?? payerId)) ?? null; const types = serviceTypes ?? options.data?.settings.defaultServiceTypes ?? []; const canRun = can('eligibility.run'); const memberName = String(member.data?._name ?? '');
  const defaults = useMemo(() => ({ member_id: memberId }), [memberId]); const defaultLabels = useMemo(() => ({ member_id: memberName }), [memberName]);

  // When the member changes, start with their first coverage that is in force on the date.
  useEffect(() => {
    if (!history.data || history.data.memberId !== memberId) return; const first = history.data.coverage.find((c) => coverageIsCurrent(c, date)) ?? history.data.coverage[0] ?? null;
    setCoverageId((current) => (current && history.data.coverage.some((c) => c.id === current) ? current : first?.id ?? null));
  }, [history.data, memberId, date]);

  // A check still waiting for the payer is watched until it has an answer.
  const pendingId = result?.check.status === 'pending' ? result.check.id : null; const live = useCheck(pendingId); const shown: CheckResult | null = live.data && pendingId ? { ...result!, ...live.data, taskId: live.data.check.task_id } : result;
  const show = (next: CheckResult) => { setResult(next); refresh();  window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100); };
  const run = async () => {
    setProblem(null); if (!memberId) { setProblem('Member is required.'); return; } setRefusal(null); if (payer?.manual) { setManualOpen(true); return; } setBusy(true);
    try { show(await runCheck({ memberId, coverageId: chosen?.id ?? undefined, payerId: chosen ? undefined : payerId ?? undefined, serviceDate: date || undefined, serviceDateTo: through || undefined, serviceTypes: types.length ? types : undefined })); }
    catch (error) { if (error instanceof ApiError && error.code === 'manual_check') { setRefusal(refusalOf(error)); setManualOpen(true); } else setProblem(errorText(error, 'The check did not run.')); } finally { setBusy(false); }
  };
  const again = async () => { if (!result) return; setBusy(true); try { show(await recheck(result.check.id)); } catch (error) { message.error(errorText(error, 'The check did not run.')); } finally { setBusy(false); } };

  if (options.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (options.error) return <Nothing title="Eligibility could not be loaded" action={<Button onClick={() => void options.refetch()}>Try again</Button>}>{errorText(options.error, '')}</Nothing>;
  const earlier = (history.data?.checks ?? []).filter((c) => c.id !== shown?.check.id).length; const linked = Boolean(initialMemberId) && memberId === initialMemberId; const none = Boolean(memberId && history.data && !coverages.length); const label = payer?.manual ? 'Record manual check' : 'Check eligibility';

  return (
    <Columns side={memberId && can('eligibility_check.view') ? <><Side title="Covered on a day"><CoveredOn key={memberId} memberId={memberId} onOpen={onOpenCheck} /></Side>{earlier > 0 && <Side title="Earlier checks"><MemberTimeline memberId={memberId} without={shown?.check.id} onOpen={onOpenCheck} limit={8} />{earlier > 8 && <Link to={`/eligibility?tab=history&member=${memberId}`}>All checks of this member</Link>}</Side>}</> : null}>
      <Notice of={[
        !canRun && { tone: 'info', title: 'Your role cannot run eligibility checks', why: <AskAdmin /> },
        problem && { tone: 'bad', title: problem },
        history.error && { tone: 'warn', title: 'Coverage could not be loaded', why: errorText(history.error, '') },
        none && { tone: 'warn', title: 'This member has no coverage on file', why: 'Add it, or choose a payer to ask with the Medi-Cal ID.', action: can('coverage.create') ? <Button size="small" onClick={() => setAddCoverage(true)}>Add coverage</Button> : undefined },
      ]} />
      <Form layout="vertical" onFinish={() => void run()} disabled={!canRun || busy} className="pg-sheet elig-ask">
        <Form.Item required label="Member" htmlFor="elig-member" className="is-wide">
          {linked && member.isLoading ? <Skeleton.Input active block /> : <LookupInput key={linked ? memberName || 'linked' : 'member'} id="elig-member" object="member" value={memberId ?? undefined} initialLabel={linked ? memberName || undefined : undefined} placeholder="Name, Medi-Cal ID or phone" onChange={(next) => { setMemberId(next); setCoverageId(null); setPayerId(null); setResult(null); setProblem(null); }} />}
        </Form.Item>
        {memberId && history.isLoading && <Skeleton.Input active block />}
        {memberId && coverages.length > 0 && (
          <Form.Item required label="Coverage" htmlFor="elig-coverage" className="is-wide" extra={chosen && shown?.check.coverage_id !== chosen.id ? (chosen.last_verified_on ? `Last checked ${formatDate(chosen.last_verified_on)}: ${chosen.last_verified_result ?? 'no result'}` : 'Never checked') : undefined}>
            <Select id="elig-coverage" showSearch={searchBox(coverages.length)} value={coverageId ?? undefined} onChange={(next) => { setCoverageId(next); setResult(null); }} options={coverages.map((c) => ({ value: c.id, label: [c.payer_name ?? 'No payer', rankLabel(c.rank), c.member_number_text && `ID ${c.member_number_text}`, !coverageIsCurrent(c, date) && 'Not in force on this date'].filter(Boolean).join(' · ') }))} />
          </Form.Item>
        )}
        {none && <Form.Item required label="Payer" htmlFor="elig-payer" className="is-wide"><Select id="elig-payer" allowClear showSearch={searchBox(payers.length)} placeholder="Select payer" value={payerId ?? undefined} onChange={(next) => setPayerId(next ?? null)} options={payers.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>}
        <Form.Item required label="Date of service" htmlFor="elig-date"><DateInput id="elig-date" value={date || undefined} onChange={(next) => { setServiceDate(next); setResult(null); }} /></Form.Item>
        {!payer?.manual && <Form.Item label="Through" htmlFor="elig-through" extra="Only to ask about a range of dates."><DateInput id="elig-through" value={through || undefined} onChange={(next) => { setThrough(next); setResult(null); }} /></Form.Item>}
        {!payer?.manual && <Form.Item label="Service type" htmlFor="elig-types"><Select id="elig-types" mode="multiple" maxCount={20} maxTagCount="responsive" showSearch={{ optionFilterProp: 'label' }} placeholder="Health benefit plan coverage" value={types} onChange={(next) => { setServiceTypes(next); setResult(null); }} options={(options.data?.serviceTypes ?? []).map((t) => ({ value: t.value, label: t.label }))} /></Form.Item>}
        {/* While the answer to this question stands below, asking again is the answer's own button. */}
        {(!shown || payer?.manual) && <Form.Item className="elig-go"><Button type={shown ? 'default' : 'primary'} htmlType="submit" loading={busy} disabled={!canRun || !memberId}>{label}</Button>{!payer?.manual && memberId && (chosen || payerId) && can('eligibility.evidence') && <Button type="text" disabled={busy} onClick={() => { setRefusal(null); setManualOpen(true); }}>Record manual check</Button>}</Form.Item>}
      </Form>
      <div ref={resultRef} className="elig-answer" hidden={!shown && !busy}>{shown ? <ResultCard data={shown} justAsked={result?.duplicate} onRecheck={() => void again()} rechecking={busy} onOpenCheck={onOpenCheck} /> : busy ? <Skeleton active paragraph={{ rows: 6 }} /> : null}</div>
      {options.data?.simulator && !payer?.manual && !shown && (
        <Folds><Fold title="Test answers" summary="This agency holds fictional records, so answers are simulated">
          <DataTable opens={null} size="middle" pagination={false} rowKey="scenario" dataSource={options.data.simulator.guide} columns={[{ title: 'Answer', dataIndex: 'label', render: (v: string) => <strong>{v}</strong> }, { title: 'Member ID ends with', dataIndex: 'memberIdEnding' }, { title: 'Last name contains', dataIndex: 'lastNameContains' }]} />
        </Fold></Folds>
      )}
      {memberId && <ManualCheckForm open={manualOpen} onClose={() => setManualOpen(false)} memberId={memberId} memberName={memberName} coverageId={chosen?.id} payer={payer} serviceDate={date} why={refusal} onSaved={(saved) => show(saved)} />}
      {memberId && <RecordForm object="coverage" open={addCoverage} onClose={() => setAddCoverage(false)} defaults={defaults} defaultLabels={defaultLabels} onSaved={() => refresh()} />}
    </Columns>
  );
}
