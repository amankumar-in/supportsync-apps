// On a member's page: a warning when coverage is not verified this month or was not active, and a
// "Coverage" tab with each coverage, a Check now button, and the history of checks.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { CodeWords } from './CodeWords';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { RecordForm } from '../../platform/RecordForm';
import { Choose, searchBox } from '../../ui/Choose';
import { Facts, MoreActions, Nothing, Notice, Section, Status, type Situation } from '../../ui/Page';
import { act } from '../cards/data';
import { RecordFiles } from '../documents/files/RecordFiles';
import { CheckDrawer } from './CheckDrawer';
import { runCheck, useEligibilityOptions, useEligibilityRefresh, useMemberHistory } from './data';
import { ManualCheckForm, refusalOf, type Refusal } from './ManualCheckForm';
import { MemberTimeline } from './MemberTimeline';
import { FindMedicareNumber } from './FindMedicareNumber';
import { coverageIsCurrent, errorText, rankLabel, resultIsActive, ResultTextTag } from './shared';
import type { Check, CoverageRow } from './types';
import { CardThumbs } from '../cards/CardThumbs';
import { useMemberCards, useOpenScans } from '../cards/data';
import { ScanCard, type CardResult } from '../cards/ScanCard';
import { ScanCardButton } from '../cards/ScanCardButton';
import { AskAdmin } from '../../platform/denied';

/** Runs a check for one coverage and shows the answer in a side panel (or the by-hand form for payers checked by hand). */
function useCoverageCheck(memberId: string, memberName: string) {
  const { message } = App.useApp();
  const options = useEligibilityOptions();
  const refresh = useEligibilityRefresh();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openCheck, setOpenCheck] = useState<string | null>(null);
  const [manual, setManualFor] = useState<CoverageRow | null>(null); const [refusal, setRefusal] = useState<Refusal | null>(null); const setManual = (c: CoverageRow | null, why: Refusal | null = null) => { setRefusal(why); setManualFor(c); };
  const payerOf = (coverage: CoverageRow | null) => options.data?.payers.find((p) => p.id === coverage?.payer_id) ?? null;

  const check = async (coverage: CoverageRow) => {
    if (payerOf(coverage)?.manual) { setManual(coverage); return; }
    setBusyId(coverage.id);
    try {
      const result = await runCheck({ memberId, coverageId: coverage.id });
      refresh();
      setOpenCheck(result.check.id);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'manual_check') setManual(coverage, refusalOf(error));
      else message.error(errorText(error, 'Could not run eligibility check.'));
    } finally { setBusyId(null); }
  };

  /** Asks every payer that can be asked at once, one after another. One that is looked up by hand opens its form at the end. */
  const checkAll = async (list: CoverageRow[]) => {
    if (list.length === 1) { await check(list[0]!); return; }
    const asked = list.filter((c) => !payerOf(c)?.manual); const byHand = list.filter((c) => payerOf(c)?.manual); setBusyId('all'); const failed: string[] = []; const reasons = new Map<string, Refusal>();
    try { for (const c of asked) { try { await runCheck({ memberId, coverageId: c.id }); } catch (error) { if (error instanceof ApiError && error.code === 'manual_check') { byHand.push(c); reasons.set(c.id, refusalOf(error)); } else failed.push(`${coverageName(c)}: ${errorText(error, 'the check did not run')}`); } } } finally { setBusyId(null); refresh(); }
    if (failed.length) message.error(failed.join(' ')); else if (asked.length) message.success(`${asked.length} checked`); if (byHand[0]) setManual(byHand[0], reasons.get(byHand[0].id));
  };

  const portal: ReactNode = (
    <>
      <CheckDrawer checkId={openCheck} onClose={() => setOpenCheck(null)} onOpenCheck={setOpenCheck} />
      <ManualCheckForm
        open={Boolean(manual)} onClose={() => setManual(null)} memberId={memberId} memberName={memberName} coverageId={manual?.id} payer={payerOf(manual)} serviceDate={options.data?.today} why={refusal}
        onSaved={(saved) => setOpenCheck(saved.check.id)}
      />
    </>
  );
  return { check, byHand: (c: CoverageRow) => setManual(c), checkAll, busyId, portal, open: setOpenCheck, payerOf, today: options.data?.today ?? '', finds: options.data?.findsMedicareNumber === true };
}

const coverageName = (coverage: CoverageRow) => coverage.payer_name ?? coverage.plan_name ?? 'this payer';

/** What is in the way of billing this member's care, said once: a change to decide, coverage that is not active, not checked, or missing. */
/** What stands in the way of a member's coverage, for the member's one notice. */
export function useCoverageSituations(member: RecordRow): { of: Array<Situation | false>; window: ReactNode } {
  const { can } = useMeta(); const history = useMemberHistory(member.id); const runner = useCoverageCheck(member.id, String(member._name ?? '')); if (!history.data || !runner.today) return { of: [], window: null };
  const all = history.data.coverage; const current = all.filter((c) => coverageIsCurrent(c, runner.today)); const deciding = new Set(history.data.changes.map((c) => String(c.coverage_id)));
  const notActive = current.filter((c) => !deciding.has(c.id) && c.last_verified_result && !resultIsActive(c.last_verified_result)); /* Nothing is left to verify once the member has died. */ const stale = member.status === 'deceased' ? [] : current.filter((c) => !notActive.includes(c) && history.data!.unverified.includes(c.id));
  const check = (c: CoverageRow, label: string) => (can('eligibility.run') ? <Button size="small" loading={runner.busyId === c.id} onClick={() => void runner.check(c)}>{label}</Button> : undefined);
  const of: Array<Situation | false> = [
    ...history.data.changes.map((c): Situation => ({ tone: c.urgent ? 'bad' : 'warn', title: 'Coverage change to decide', why: String(c.summary ?? '').split('\n')[0], action: <Link to={`/eligibility/changes/${c.id}`}><Button size="small">Decide</Button></Link> })),
    ...notActive.map((c): Situation => ({ tone: 'bad', title: `${coverageName(c)}: ${String(c.last_verified_result).toLowerCase()} at the last check`, why: `Checked ${formatDate(c.last_verified_on)}. Claims may be denied.`, action: check(c, 'Check again') })),
    stale.length > 0 && { tone: 'warn', title: 'Eligibility check due', why: `${stale.map((c) => `${coverageName(c)}, ${c.last_verified_on ? `last checked ${formatDate(c.last_verified_on)}` : 'never checked'}`).join('; ')}.`, action: can('eligibility.run') ? <Button size="small" loading={runner.busyId !== null} onClick={() => void runner.checkAll(stale)}>{stale.every((c) => runner.payerOf(c)?.manual) ? 'Record manual check' : 'Check eligibility'}</Button> : undefined },
    ...current.filter((c) => c.qmb_from && (!c.qmb_to || c.qmb_to >= runner.today)).map((): Situation => ({ tone: 'info', title: 'Qualified Medicare Beneficiary: do not bill the member for Medicare cost sharing' })),
    ...history.data.warnings.map((w): Situation => ({ tone: 'warn', title: w.message, action: w.key.startsWith('msp:') && can('coverage.edit') ? <Link to={`/o/member/${member.id}?tab=eligibility&msp=${w.key.slice(4)}`}><Button size="small">Answer</Button></Link> : undefined })),
    !current.length && member.status === 'active' && { tone: 'warn', title: all.length ? 'No coverage in force today' : 'No coverage on file', action: <Link to={`/o/member/${member.id}?tab=eligibility`}><Button size="small">Open coverage</Button></Link> },
  ];
  return { of, window: runner.portal };
}

/** Every detail with where it comes from: a payer's answer opens its check, a typed value names the person. */
function details(c: CoverageRow, open: (id: string) => void, county: (value: string) => string): Array<[ReactNode, ReactNode]> {
  const line = (label: string, value: ReactNode, field?: string): Array<[ReactNode, ReactNode]> => {
    if (value === null || value === undefined || value === '') return []; const fact = field ? c.payer_facts?.[field] : undefined;
    return [[label, <>{value}{fact && <small className="elig-source l-quiet l-block">{fact.check_id ? <button type="button" onClick={() => open(fact.check_id!)}>{fact.source}, {formatDate(fact.on)}</button> : `${fact.source}, ${formatDate(fact.on)}`}</small>}</>]];
  };
  const money = (v: number | null | undefined) => (v === null || v === undefined ? null : formatMoney(v)); const range = (a?: string | null, b?: string | null) => (a ? `${formatDate(a)} to ${formatDate(b) || 'no end date'}` : null);
  return [
    ...line('Plan', c.plan_name), ...line('Member ID', c.member_number_text || <Status tone="warn">Missing</Status>), ...line('Group number', c.group_number), ...line('Coverage dates', `${formatDate(c.effective_date) || 'No start date'} to ${formatDate(c.end_date) || 'no end date'}`), ...line('Subscriber', c.subscriber_name),
    ...line('Aid code', c.aid_code ? <CodeWords set="medi_cal_aid" code={c.aid_code} /> : null, 'aid_code'), ...line('County', c.county ? county(c.county) : null, 'county'), ...line('Managed care plan', c.managed_care_plan, 'managed_care_plan'), ...line('Share of cost', c.share_of_cost ? money(c.share_of_cost) : null, 'share_of_cost'), ...line('Other health coverage code', c.ohc_code ? <CodeWords set="medi_cal_ohc" code={c.ohc_code} /> : null, 'ohc_code'), ...line('Card issued', formatDate(c.card_issue_date), 'card_issue_date'), ...line('State eligibility verified', formatDate(c.state_verified_on)), ...line('Plan enrollment verified', formatDate(c.plan_verified_on)),
    ...line('Medicare Part A', range(c.part_a_start, c.part_a_end), 'part_a_start'), ...line('Medicare Part B', range(c.part_b_start, c.part_b_end), 'part_b_start'), ...line('Medicare Advantage', [c.advantage_plan, c.advantage_contract, c.advantage_start ? `from ${formatDate(c.advantage_start)}${c.advantage_end ? ` to ${formatDate(c.advantage_end)}` : ''}` : null].filter(Boolean).join(', '), 'advantage_plan'), ...line('Part D plan', c.part_d_plan, 'part_d_plan'), ...line('Qualified Medicare Beneficiary', range(c.qmb_from, c.qmb_to), 'qmb_from'), ...line('Primary before Medicare', c.medicare_secondary ? 'Another payer pays first' : null), ...line('Secondary payer questions', c.msp_answered_on ? `Answered ${formatDate(c.msp_answered_on)} by ${c.msp_answers?.answered_by ?? ''}` : null),
    ...(c.no_copay ? line('Copay', 'No copay') : line('Copay', money(c.copay), 'copay')), ...line('Deductible', money(c.deductible), 'deductible'), ...line('Coinsurance', c.coinsurance_pct === null || c.coinsurance_pct === undefined ? null : `${c.coinsurance_pct}%`, 'coinsurance_pct'),
  ];
}

type Dialog = 'said' | 'stop' | 'confirm' | 'msp' | 'files'; const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
const ANSWERS = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unknown', label: 'Not known' }];
/** The short questions about one coverage. */
function CoverageDialog({ kind, coverage, checks, onClose, onSaved }: { kind: Dialog; coverage: CoverageRow; checks: Check[]; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const msp = useQuery({ queryKey: ['eligibility', 'msp'], enabled: kind === 'msp', queryFn: () => act<{ questions: Array<{ key: string; label: string }> }>('list_medicare_secondary_questions', {}) });
  const run = async (name: string, input: Record<string, unknown>, done: string) => { setBusy(true); setProblem(null); try { await act(name, { coverage_id: coverage.id, ...input }); void message.success(done); onSaved(); onClose(); } catch (e) { setProblem(errorText(e, 'This was not saved.')); } finally { setBusy(false); } };
  const error = <Notice of={[problem && { tone: 'bad', title: problem }]} />; const proofs = checks.filter((k) => k.payer_id === coverage.payer_id && k.status === 'active' && !k.replaced_by_id);
  if (kind === 'files') return <Drawer open title={`Files of ${coverageName(coverage)}`} size={960} onClose={onClose} destroyOnHidden><RecordFiles object="coverage" id={coverage.id} label={coverageName(coverage)} /></Drawer>;
  if (kind === 'msp') return (
    <Drawer open title="Medicare Secondary Payer questions" size={640} onClose={onClose} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save answers</Button></div>}>
      {error}{msp.isLoading ? <Skeleton active /> : <Form form={form} layout="vertical" initialValues={{ answered_on: agencyToday(), ...(coverage.msp_answers ? { answers: coverage.msp_answers.answers, details: coverage.msp_answers.details } : {}) }} onFinish={(v) => void run('save_medicare_secondary_questions', v as Record<string, unknown>, 'Answers saved')}>
        {(msp.data?.questions ?? []).map((q) => <Form.Item key={q.key} name={['answers', q.key]} label={q.label} rules={[{ required: true, message: 'Choose an answer.' }]}><Choose options={ANSWERS} /></Form.Item>)}
        <Form.Item name="details" label="Other payers, with policy numbers"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item><div className="elig-two"><Form.Item name="answered_by" label="Answered by" rules={need('Answered by')}><Input maxLength={160} /></Form.Item><Form.Item name="answered_on" label="Date answered" rules={need('Date answered')}><DateInput /></Form.Item></div>
      </Form>}
    </Drawer>
  );
  const [title, ok] = kind === 'said' ? ['Record what the member said', 'Record'] : kind === 'stop' ? [`Stop using ${coverageName(coverage)}`, 'Stop using'] : ['Mark coverage verified', 'Mark verified'];
  return (
    <Modal open title={title} okText={ok} okButtonProps={{ loading: busy, danger: kind === 'stop', disabled: kind === 'confirm' && !proofs.length }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      {error}
      <Form form={form} layout="vertical" initialValues={{ check_id: proofs.length === 1 ? proofs[0]!.id : undefined }} onFinish={(v: Record<string, unknown>) => void (kind === 'said' ? run('report_coverage_change', v, 'Recorded. A task asks for an eligibility check.') : kind === 'stop' ? run('deactivate_coverage', v, 'No longer used') : run('mark_coverage_verified', v, 'Coverage verified'))}>
        {kind === 'said' && <><Form.Item name="said" label="What the member said" rules={need('What the member said')}><Input.TextArea rows={3} maxLength={1000} /></Form.Item><Form.Item name="new_plan" label="Plan reported"><Input maxLength={200} /></Form.Item></>}
        {kind === 'stop' && <><p>New checks and charges no longer use it. It stays on file and can be used again. If the plan ended, set an end date instead.</p><Form.Item name="reason" label="Reason" rules={need('Reason')}><Input maxLength={500} /></Form.Item></>}
        {kind === 'confirm' && (proofs.length ? <Form.Item name="check_id" label="Supporting eligibility check" rules={need('Check')}><Select showSearch={searchBox(proofs.length)} options={proofs.map((k) => ({ value: k.id, label: `${k.number}, ${formatDateTime(k.run_at)}` }))} /></Form.Item> : <p>No check of this payer says that the coverage is active. Check eligibility first.</p>)}
      </Form>
    </Modal>
  );
}

export function MemberCoverageTab({ member }: { member: RecordRow }) {
  const { meta } = useMeta(); const countyName = (value: string) => meta.picklists.find((l) => l.key === 'county_ca')?.options.find((o) => o.value === value)?.label ?? value;
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useEligibilityRefresh(); const memberName = String(member._name ?? ''); const history = useMemberHistory(member.id); const runner = useCoverageCheck(member.id, memberName);
  const [adding, setAdding] = useState(false); const [finding, setFinding] = useState(false); const [editId, setEditId] = useState<string | null>(null); const [old, setOld] = useState(false); const [dialog, setDialog] = useState<{ kind: Dialog; coverage: CoverageRow } | null>(null); const [scanned, setScanned] = useState<string | null>(null);
  const editing = useRecord('coverage', editId ?? undefined); const defaults = useMemo(() => ({ member_id: member.id }), [member.id]); const labels = useMemo(() => ({ member_id: memberName }), [memberName]); const canRun = can('eligibility.run'); const cards = useMemberCards(member.id, can('coverage.view')); const waiting = useOpenScans(member.id, can('coverage.view'));
  const [params, setParams] = useSearchParams(); const reviewing = params.get('card'); const review = (id: string | null) => { const next = new URLSearchParams(params); if (id) next.set('card', id); else next.delete('card'); setParams(next, { replace: true }); };
  // The notice above links straight to the questions.
  const asked = params.get('msp'); const askedOf = asked ? history.data?.coverage.find((c) => c.id === asked) ?? null : null; const doneAsking = () => { const next = new URLSearchParams(params); next.delete('msp'); setParams(next, { replace: true }); };
  const cardSaved = (r: CardResult) => { refresh(); if (reviewing) review(null); setScanned(r.checkEligibility ? r.coverageId : null); }; const again = async (c: CoverageRow) => { try { await act('reactivate_coverage', { coverage_id: c.id }); void message.success('In use again'); refresh(); } catch (e) { void message.error(errorText(e, 'This was not saved.')); } };
  if (!can('eligibility_check.view')) return <Nothing title="Your role cannot see coverage checks"><AskAdmin /></Nothing>; if (history.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (history.error || !history.data) return <Nothing title="Coverage could not be loaded" action={<Button onClick={() => void history.refetch()}>Try again</Button>}>{errorText(history.error, '')}</Nothing>;
  const all = history.data.coverage; const current = all.filter((c) => coverageIsCurrent(c, runner.today)); const past = all.filter((c) => !current.includes(c)); const fresh = scanned ? all.find((c) => c.id === scanned) : undefined;
  const block = (c: CoverageRow) => {
    const inUse = (c.status ?? 'active') === 'active'; const live = current.includes(c); const manual = runner.payerOf(c)?.manual; const card = cards.data?.cards.find((x) => x.coverage_id === c.id);
    return (
      <Section key={c.id} title={<>{coverageName(c)} <Status tone="none">{rankLabel(c.rank)}</Status>{!live && <Status tone="warn">{inUse ? 'Inactive' : 'Not used'}</Status>}{c.imported_unverified && <Status tone="warn">Imported, not verified</Status>}</>} extra={<MoreActions label={`Actions for ${coverageName(c)}`} items={[
          ...(canRun && inUse ? [{ key: 'check', label: manual ? 'Record manual check' : 'Check eligibility', onClick: () => void runner.check(c) }] : []), ...(!manual && inUse && can('eligibility.evidence') ? [{ key: 'hand', label: 'Record manual check', onClick: () => runner.byHand(c) }] : []), ...(can('coverage.edit') ? [{ key: 'edit', label: 'Edit', onClick: () => setEditId(c.id) }] : []), ...(can('coverage.view') && live ? [{ key: 'said', label: 'Member reported a change', onClick: () => setDialog({ kind: 'said', coverage: c }) }] : []), ...(c.payer_type?.startsWith('medicare') && can('coverage.edit') ? [{ key: 'msp', label: 'Medicare Secondary Payer questions', onClick: () => setDialog({ kind: 'msp', coverage: c }) }] : []),
          ...(can('coverage.edit') && canRun && history.data!.checks.some((k) => k.payer_id === c.payer_id && k.status === 'active' && !k.replaced_by_id) ? [{ key: 'ok', label: 'Mark verified', onClick: () => setDialog({ kind: 'confirm', coverage: c }) }] : []), ...(can('document.view') ? [{ key: 'files', label: 'Files', onClick: () => setDialog({ kind: 'files', coverage: c }) }] : []),
          ...(can('coverage.edit') ? [{ type: 'divider' as const }, inUse ? { key: 'stop', label: 'Stop using', danger: true, onClick: () => setDialog({ kind: 'stop', coverage: c }) } : { key: 'use', label: 'Use again', onClick: () => void again(c) }] : []),
        ]} />}>
        <Facts items={[['Last checked', <>{c.last_verified_on ? `${formatDate(c.last_verified_on)} ` : <Status tone={live ? 'warn' : 'none'}>Never</Status>}{c.last_verified_result && (c.last_check_id ? <button type="button" className="elig-plain" onClick={() => runner.open(c.last_check_id)}><ResultTextTag text={c.last_verified_result} /></button> : <ResultTextTag text={c.last_verified_result} />)}</>], ...details(c, (id) => runner.open(id), countyName)]} />
        {card && <CardThumbs card={card} />}
      </Section>
    );
  };
  return (
    <>
      <Notice of={[
        ...(waiting.data?.scans ?? []).filter((x) => x.kind === 'insurance').map((x): Situation => ({ tone: 'info', title: x.source === 'member_app' ? `The member sent an insurance card, ${formatDate(x.taken_at)}` : `Insurance card photo to review, ${formatDate(x.taken_at)}`, action: <Button size="small" onClick={() => review(x.id)}>Review card</Button> })),
        fresh && canRun && { tone: 'info', title: 'Card saved. The coverage is not checked yet.', action: <Button size="small" loading={runner.busyId === fresh.id} onClick={() => void runner.check(fresh).then(() => setScanned(null))}>Check eligibility</Button> },
      ]} />
      <div className="elig-show"><span className="ss-toolbar-spacer" />{runner.finds && <Button onClick={() => setFinding(true)}>Find Medicare number</Button>}<ScanCardButton kind="insurance" memberId={member.id} onSaved={cardSaved} />{can('coverage.create') && <Button onClick={() => setAdding(true)}>Add coverage</Button>}</div>
      {!all.length && <Nothing title="No coverage" />}{current.map(block)}
      {past.length > 0 && <Button type="text" onClick={() => setOld(!old)}>{old ? 'Hide coverage not in force' : `Show ${past.length} not in force`}</Button>}{old && past.map(block)}
      <Section title="Checks" extra={<Link to={`/eligibility?member=${member.id}`}>All eligibility checks</Link>}><MemberTimeline memberId={member.id} onOpen={runner.open} limit={8} /></Section>
      {runner.portal}{askedOf && <CoverageDialog kind="msp" coverage={askedOf} checks={[]} onClose={doneAsking} onSaved={refresh} />}{dialog && <CoverageDialog kind={dialog.kind} coverage={dialog.coverage} checks={history.data.checks} onClose={() => setDialog(null)} onSaved={refresh} />}
      {finding && <FindMedicareNumber member={member} onClose={() => setFinding(false)} onAddCoverage={can('coverage.create') ? () => { setFinding(false); setAdding(true); } : undefined} />}
      {reviewing && <ScanCard key={reviewing} kind="insurance" memberId={member.id} scanId={reviewing} onClose={() => review(null)} onSaved={cardSaved} />}
      <RecordForm object="coverage" open={adding} onClose={() => setAdding(false)} defaults={defaults} defaultLabels={labels} onSaved={() => refresh()} /><RecordForm object="coverage" open={Boolean(editId) && Boolean(editing.data)} record={editing.data} onClose={() => setEditId(null)} onSaved={() => refresh()} />
    </>
  );
}
