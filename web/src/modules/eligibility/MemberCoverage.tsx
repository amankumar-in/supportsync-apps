// The Coverage place of a member: who pays for the care, and whether it is active today. One thing to do when something is wrong, then the coverage that pays first as a card, the others and
// the ended ones as rows, and every check that was made. Precedents: the coverage page of a patient in athenaOne and Tebra (status with its day first), and Availity for the answer of a payer.
import { App, Button, Skeleton } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { useAsked } from '../../lib/asked';
import { formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { AskAdmin } from '../../platform/denied';
import { PlaceActions } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { Band, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Fold, MoreActions, Nothing, Notice, Panel, Status, type Situation } from '../../ui/Page';
import { CardThumbs } from '../cards/CardThumbs';
import { act, useMemberCards, useOpenScans } from '../cards/data';
import { ScanCard, type CardResult } from '../cards/ScanCard';
import { CheckDrawer } from './CheckDrawer';
import { CoverageDetails, CoverageDrawer, CoverageFigures } from './CoverageCard';
import { AskDay, CoverageDialog, type CoverageAsk } from './CoverageDialogs';
import { runCheck, useEligibilityOptions, useEligibilityRefresh, useMemberHistory } from './data';
import { FindMedicareNumber } from './FindMedicareNumber';
import { ManualCheckForm, refusalOf, type Refusal } from './ManualCheckForm';
import { MemberTimeline } from './MemberTimeline';
import { CoveredOn } from './Questions';
import { coverageIsCurrent, coverageName, errorText, paysWords, resultIsActive, ResultTextTag } from './shared';
import type { CheckStatus, CoverageRow, MemberHistory } from './types';
import '../../styles/member-money.css';

/** Runs a check for one coverage and shows the answer in a side panel (or the by-hand form for payers checked by hand). */
function useCoverageCheck(memberId: string, memberName: string) {
  const { message } = App.useApp();
  const options = useEligibilityOptions();
  const refresh = useEligibilityRefresh();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openCheck, setOpenCheck] = useState<string | null>(null);
  const [manual, setManualFor] = useState<{ coverage: CoverageRow; on?: string } | null>(null); const [refusal, setRefusal] = useState<Refusal | null>(null);
  const setManual = (coverage: CoverageRow | null, why: Refusal | null = null, on?: string) => { setRefusal(why); setManualFor(coverage && { coverage, on }); };
  const payerOf = (coverage: CoverageRow | null | undefined) => options.data?.payers.find((p) => p.id === coverage?.payer_id) ?? null;

  const check = async (coverage: CoverageRow, on?: string) => {
    if (payerOf(coverage)?.manual) { setManual(coverage, null, on); return; }
    setBusyId(coverage.id);
    try {
      const result = await runCheck({ memberId, coverageId: coverage.id, serviceDate: on });
      refresh();
      setOpenCheck(result.check.id);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'manual_check') setManual(coverage, refusalOf(error), on);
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
        open={Boolean(manual)} onClose={() => setManual(null)} memberId={memberId} memberName={memberName} coverageId={manual?.coverage.id} payer={payerOf(manual?.coverage)} serviceDate={manual?.on ?? options.data?.today} why={refusal}
        onSaved={(saved) => setOpenCheck(saved.check.id)}
      />
    </>
  );
  return { check, byHand: (c: CoverageRow, on?: string) => setManual(c, null, on), checkAll, busyId, portal, open: setOpenCheck, payerOf, loading: options.isLoading, today: options.data?.today ?? '', finds: options.data?.findsMedicareNumber === true };
}

/** What stands in the way of a member's coverage, for the member's one notice on the first place: a change to decide, coverage that is not active, not checked, or missing. */
export function useCoverageSituations(member: RecordRow): { of: Array<Situation | false>; window: ReactNode } {
  const { can } = useMeta(); const history = useMemberHistory(member.id); const runner = useCoverageCheck(member.id, String(member._name ?? '')); if (!history.data || !runner.today) return { of: [], window: null };
  const { current, notActive, stale } = standing(member, history.data, runner.today); const all = history.data.coverage; const place = memberAddress(member.id, 'coverage');
  const check = (c: CoverageRow, label: string) => (can('eligibility.run') ? <Button size="small" loading={runner.busyId === c.id} onClick={() => void runner.check(c)}>{label}</Button> : undefined);
  const of: Array<Situation | false> = [
    ...history.data.changes.map((c): Situation => ({ tone: c.urgent ? 'bad' : 'warn', title: 'Coverage change to decide', why: String(c.summary ?? '').split('\n')[0], action: <Link to={`/eligibility/changes/${c.id}`}><Button size="small">Decide</Button></Link> })),
    ...notActive.map((c): Situation => ({ tone: 'bad', title: `${coverageName(c)}: ${String(c.last_verified_result).toLowerCase()} at the last check`, why: `Checked ${formatDate(c.last_verified_on)}. Claims may be denied.`, action: check(c, 'Check again') })),
    stale.length > 0 && { tone: 'warn', title: 'Eligibility check due', why: `${stale.map((c) => `${coverageName(c)}, ${c.last_verified_on ? `last checked ${formatDate(c.last_verified_on)}` : 'never checked'}`).join('; ')}.`, action: can('eligibility.run') ? <Button size="small" loading={runner.busyId !== null} onClick={() => void runner.checkAll(stale)}>{stale.every((c) => runner.payerOf(c)?.manual) ? 'Record manual check' : 'Check eligibility'}</Button> : undefined },
    ...current.filter((c) => qmb(c, runner.today)).map((): Situation => ({ tone: 'info', title: 'Qualified Medicare Beneficiary: do not bill the member for Medicare cost sharing' })),
    ...history.data.warnings.map((w): Situation => ({ tone: 'warn', title: w.message, action: w.key.startsWith('msp:') && can('coverage.edit') ? <Link to={`${place}&msp=${w.key.slice(4)}`}><Button size="small">Answer</Button></Link> : undefined })),
    !current.length && member.status === 'active' && { tone: 'warn', title: all.length ? 'No coverage in force today' : 'No coverage on file', action: <Link to={place}><Button size="small">Open coverage</Button></Link> },
  ];
  return { of, window: runner.portal };
}

const qmb = (c: CoverageRow, today: string) => Boolean(c.qmb_from && (!c.qmb_to || c.qmb_to >= today));
/** Which coverages are in force today, the first payer first, and which of them need something. */
function standing(member: RecordRow, h: MemberHistory, today: string) {
  const current = h.coverage.filter((c) => coverageIsCurrent(c, today)).sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9)); const deciding = new Set(h.changes.map((c) => String(c.coverage_id)));
  const notActive = current.filter((c) => !deciding.has(c.id) && c.last_verified_result && !resultIsActive(c.last_verified_result)); /* Nothing is left to verify once the member has died. */ const stale = member.status === 'deceased' ? [] : current.filter((c) => !notActive.includes(c) && h.unverified.includes(c.id));
  return { current, notActive, stale };
}
const UNSURE: CheckStatus[] = ['not_found', 'rejected', 'payer_unavailable', 'error', 'unknown'];

export function MemberCoverageTab({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useEligibilityRefresh(); const memberName = String(member._name ?? ''); const called = String(member.preferred_name || member.first_name || 'the member');
  const history = useMemberHistory(member.id); const runner = useCoverageCheck(member.id, memberName); const canRun = can('eligibility.run'); const mayAdd = can('coverage.create'); const mayEdit = can('coverage.edit'); const see = can('coverage.view');
  const [adding, stopAdding, add] = useAsked('coverage'); const [asking, stopAsking, askDay] = useAsked('check'); const [scanning, stopScanning, scan] = useAsked('card');
  const [finding, setFinding] = useState(false); const [openId, setOpenId] = useState<string | null>(null); const [dialog, setDialog] = useState<{ kind: CoverageAsk; coverage: CoverageRow } | null>(null);
  const defaults = useMemo(() => ({ member_id: member.id }), [member.id]); const labels = useMemo(() => ({ member_id: memberName }), [memberName]); const cards = useMemberCards(member.id, see); const waiting = useOpenScans(member.id, see);
  // A photo to review, a coverage to correct, and the questions about who pays first, have addresses of their own: a task, an email or the notice on the first place opens them.
  const [params, setParams] = useSearchParams(); const reviewing = params.get('card'); const setAt = (key: string, value: string | null) => setParams((was) => { const next = new URLSearchParams(was); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true }); const drop = (key: string) => setAt(key, null);
  const editId = params.get('edit'); const setEditId = (id: string | null) => setAt('edit', id); const editing = useRecord('coverage', mayEdit && editId ? editId : undefined);
  const askedMsp = params.get('msp'); const mspOf = askedMsp ? history.data?.coverage.find((c) => c.id === askedMsp) ?? null : null;
  const cardSaved = (r: CardResult) => { refresh(); if (reviewing) drop('card'); if (scanning) stopScanning(); if (r.checkEligibility && canRun) void message.success('Card saved. Check the coverage next.'); };
  const again = async (c: CoverageRow) => { try { await act('reactivate_coverage', { coverage_id: c.id }); void message.success('In use again'); refresh(); } catch (e) { void message.error(errorText(e, 'This was not saved.')); } };
  if (!can('eligibility_check.view')) return <Panel><Nothing title="Your role cannot see coverage checks"><AskAdmin /></Nothing></Panel>;
  if (history.isLoading || runner.loading) return <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>;
  if (history.error || !history.data) return <Panel><Nothing title="Coverage could not be loaded" action={<Button onClick={() => void history.refetch()}>Try again</Button>}>{errorText(history.error, '')}</Nothing></Panel>;

  const h = history.data; const all = h.coverage; const { current, notActive, stale } = standing(member, h, runner.today); const first = current[0]; const others = current.slice(1); const past = all.filter((c) => !current.includes(c)); const mayScan = mayAdd || mayEdit;
  const manual = (c: CoverageRow | undefined) => Boolean(runner.payerOf(c)?.manual); const busy = runner.busyId !== null; const checkNow = current.length > 0 && current.every(manual) ? 'Record a check' : 'Check now';
  const provable = (c: CoverageRow) => h.checks.some((k) => k.payer_id === c.payer_id && k.status === 'active' && !k.replaced_by_id);
  const actions = (c: CoverageRow) => { const inUse = (c.status ?? 'active') === 'active'; const live = current.includes(c); return [
    ...(canRun && inUse ? [{ key: 'check', label: manual(c) ? 'Record a check made by hand' : 'Check now', onClick: () => void runner.check(c) }] : []), ...(!manual(c) && inUse && can('eligibility.evidence') ? [{ key: 'hand', label: 'Record a check made by hand', onClick: () => runner.byHand(c) }] : []),
    ...(mayEdit ? [{ key: 'edit', label: 'Edit', onClick: () => setEditId(c.id) }] : []), ...(see && live ? [{ key: 'said', label: 'Member reported a change', onClick: () => setDialog({ kind: 'said', coverage: c }) }] : []), ...(c.payer_type?.startsWith('medicare') && mayEdit ? [{ key: 'msp', label: 'Who pays before Medicare', onClick: () => setDialog({ kind: 'msp', coverage: c }) }] : []),
    ...(mayEdit && canRun && provable(c) ? [{ key: 'ok', label: 'Mark verified', onClick: () => setDialog({ kind: 'confirm', coverage: c }) }] : []), ...(can('document.view') ? [{ key: 'files', label: 'Files', onClick: () => setDialog({ kind: 'files', coverage: c }) }] : []),
    ...(mayEdit ? [{ type: 'divider' as const }, inUse ? { key: 'stop', label: 'Stop using', danger: true, onClick: () => setDialog({ kind: 'stop', coverage: c }) } : { key: 'use', label: 'Use again', onClick: () => void again(c) }] : []),
  ]; };
  const menu = (c: CoverageRow) => <MoreActions label={`Actions for ${coverageName(c)}`} items={actions(c)} />;
  const addButton = (solid?: boolean) => mayAdd && <Button type={solid ? 'primary' : 'default'} onClick={add}>Add coverage</Button>;

  // The one thing to do now, the heaviest first. What else is known stands in one notice under it.
  const card = (waiting.data?.scans ?? []).find((x) => x.kind === 'insurance'); const change = h.changes[0]; const bad = notActive[0];
  // The last try did not get an answer about the coverage: that says nothing about whether it is active.
  const unsure = stale.map((c) => ({ c, k: h.checks.find((k) => !k.replaced_by_id && (k.coverage_id ? k.coverage_id === c.id : k.payer_id === c.payer_id)) })).find((x) => x.k && UNSURE.includes(x.k.status));
  const due = stale[0]; const doCheck = (list: CoverageRow[], label: string) => canRun && <Button type="primary" loading={busy} onClick={() => void runner.checkAll(list)}>{label}</Button>;
  const lead: ReactNode = change ? <Band mark={<Icon name="warning" size={24} />} title="A coverage change waits for a decision" actions={<Link to={`/eligibility/changes/${change.id}`}><Button type="primary">Decide</Button></Link>}>{String(change.summary ?? '').split('\n')[0]}</Band>
    : bad ? <Band mark={<Icon name="warning" size={24} />} title={`${coverageName(bad)} says the coverage is not active`} actions={<>{addButton()}{doCheck([bad], 'Check again')}</>}>Checked {formatDate(bad.last_verified_on)}. Claims can be denied. Ask {called} about new coverage, or check again.</Band>
      : !all.length ? <Panel><Nothing sign="shield" title="No coverage on file" action={mayAdd && <div className="mb-acts">{mayScan && <Button onClick={scan}>Scan card</Button>}{addButton(true)}</div>}>Add who pays for the care of {called}. Without coverage nothing can be billed.</Nothing></Panel>
      : !current.length ? <Band mark={<Icon name="shield" size={24} />} calm={!mayAdd} title="No coverage is active today" actions={mayAdd && <>{mayScan && <Button onClick={scan}>Scan card</Button>}{addButton(true)}</>}>{`What ended stands below. Ask ${called} about new coverage.`}</Band>
        : card ? <Band mark={<Icon name="camera" size={24} />} title={card.source === 'member_app' ? `${called} sent an insurance card` : 'An insurance card photo is not finished'} actions={mayScan && <Button type="primary" onClick={() => setAt('card', card.id)}>Review card</Button>}>Taken {formatDate(card.taken_at)}. Compare what was read with the picture, then save it.</Band>
          : unsure ? <Band mark={<Icon name="warning" size={24} />} title={unsure.k!.status === 'not_found' ? `${coverageName(unsure.c)} could not find ${called}` : `${coverageName(unsure.c)} did not confirm the coverage`} actions={<>{mayEdit && ['not_found', 'rejected'].includes(unsure.k!.status) && <Button onClick={() => setEditId(unsure.c.id)}>Correct the details</Button>}{doCheck([unsure.c], 'Check again')}</>}>{unsure.k!.reject_fix || (unsure.k!.status === 'not_found' ? 'Compare the member ID, name and date of birth with the card.' : 'Whether it is active is not known yet.')} <button type="button" className="mm-plain" onClick={() => runner.open(unsure.k!.id)}>Read the answer</button></Band>
            : due ? <Band mark={<Icon name="shield" size={24} />} calm={!canRun} title={due.last_verified_on ? 'Coverage needs a new check' : 'Coverage was never checked'} actions={doCheck(stale, stale.every(manual) ? 'Record a check' : 'Check now')}>{due.last_verified_on ? `Last checked ${formatDate(due.last_verified_on)}. Coverage can end at any month’s end.` : `Ask ${stale.length > 1 ? 'the payers' : coverageName(due)} whether it is active, before the next visit.`}</Band> : null;
  const solid = !lead || (lead && !canRun && !mayAdd);
  const also: Array<Situation | false> = [
    ...h.changes.slice(1).map((c): Situation => ({ tone: 'warn', title: 'One more coverage change to decide', why: String(c.summary ?? '').split('\n')[0], action: <Link to={`/eligibility/changes/${c.id}`}><Button size="small">Decide</Button></Link> })),
    ...notActive.filter((c) => change || c !== bad).map((c): Situation => ({ tone: 'bad', title: `${coverageName(c)}: not active at the check of ${formatDate(c.last_verified_on)}`, action: canRun && <Button size="small" loading={runner.busyId === c.id} onClick={() => void runner.check(c)}>Check again</Button> })),
    ...current.filter((c) => qmb(c, runner.today)).map((): Situation => ({ tone: 'info', title: `Do not bill ${called} for Medicare cost sharing`, why: 'Qualified Medicare Beneficiary: Medi-Cal pays it.' })),
    ...h.warnings.map((w): Situation => ({ tone: 'warn', title: w.message, action: w.key.startsWith('msp:') && mayEdit ? <Button size="small" onClick={() => { const c = all.find((x) => x.id === w.key.slice(4)); if (c) setDialog({ kind: 'msp', coverage: c }); }}>Answer</Button> : undefined })),
  ];
  const row = (c: CoverageRow, live: boolean): RowItem => ({ key: c.id, icon: 'shield', tone: live ? 'coral' : 'none', title: coverageName(c), onClick: () => setOpenId(c.id), actions: menu(c),
    note: [live && paysWords(c.rank), c.plan_name !== coverageName(c) && c.plan_name, c.member_number_text && `Member ID ${c.member_number_text}`, live ? c.effective_date && `Since ${formatDate(c.effective_date)}` : `${formatDate(c.effective_date) || 'No start date'} to ${formatDate(c.end_date) || 'no end date'}`].filter(Boolean).join(' · '),
    end: live ? <>{c.imported_unverified && <Status tone="warn">Imported, not verified</Status>} <ResultTextTag text={c.last_verified_result} /></> : <Status tone="none">{(c.status ?? 'active') !== 'active' ? 'Not used' : c.effective_date && c.effective_date.slice(0, 10) > runner.today ? 'Starts later' : 'Ended'}</Status> });
  const opened = openId ? all.find((c) => c.id === openId) : undefined;
  const parts: RowItem[] = first && first.payer_type?.startsWith('medicare') ? [{ key: 'msp', icon: 'numbers', tone: 'none', title: 'Who pays before Medicare', note: first.msp_answered_on ? `Answered ${formatDate(first.msp_answered_on)} by ${first.msp_answers?.answered_by ?? 'the member'}${first.medicare_secondary ? '. Another payer pays first' : ''}` : 'Not answered yet', ...(mayEdit ? { onClick: () => setDialog({ kind: 'msp', coverage: first }) } : {}) }] : [];

  return (
    <div className="mm-stack plc-stack">
      <PlaceActions>
        <MoreActions items={[
          ...(canRun && current.length ? [{ key: 'day', label: 'Check for another day', onClick: askDay }] : []), ...(runner.finds ? [{ key: 'find', label: 'Find Medicare number', onClick: () => setFinding(true) }] : []), { key: 'all', label: <Link to={`/eligibility?tab=history&member=${member.id}`}>All eligibility checks</Link> },
        ]}>{mayScan && current.length > 0 && <Button icon={<Icon name="camera" />} onClick={scan}>Scan card</Button>}{current.length > 0 && !bad && addButton()}</MoreActions>
        {canRun && current.length > 0 && solid && <Button type="primary" loading={busy} onClick={() => void runner.checkAll(current)}>{checkNow}</Button>}
      </PlaceActions>
      {lead}
      <Notice of={also} />
      {first && (
        <Panel className="mm-cover" title={coverageName(first)} extra={menu(first)}>
          <CoverageFigures c={first} open={runner.open} />
          {parts.length > 0 && <Rows items={parts} />}
          {cards.data?.cards.filter((x) => x.coverage_id === first.id).map((x) => <CardThumbs key={x.coverage_id} card={x} />)}
          <Fold title="All details" summary="Plan, dates, codes, and where each came from"><CoverageDetails c={first} open={runner.open} /></Fold>
        </Panel>
      )}
      {others.length > 0 && <Panel title="Pays after it" count={others.length}><Rows label="Other coverage" items={others.map((c) => row(c, true))} /></Panel>}
      {h.checks.length > 0 && <Panel title="Checks" count={h.checks.length} extra={h.checks.length > 5 ? <Link to={`/eligibility?tab=history&member=${member.id}`}>All checks</Link> : undefined}>
        <MemberTimeline memberId={member.id} onOpen={runner.open} limit={5} />
        <Fold title="Was it active on a day?" summary="From the checks on file"><CoveredOn memberId={member.id} onOpen={runner.open} /></Fold>
      </Panel>}
      {past.length > 0 && <Panel title="Ended or not used" count={past.length}><Rows label="Ended or not used" items={past.map((c) => row(c, false))} /></Panel>}
      {runner.portal}
      {asking && current.length > 0 && canRun && runner.today && <AskDay memberId={member.id} list={current} today={runner.today} onClose={stopAsking} onAsk={(c, on) => void runner.check(c, on)} onByHand={can('eligibility.evidence') ? (c, on) => runner.byHand(c, on) : undefined} />}
      {opened && <CoverageDrawer c={opened} live={current.includes(opened)} card={cards.data?.cards.find((x) => x.coverage_id === opened.id)} open={(id) => { setOpenId(null); runner.open(id); }} onClose={() => setOpenId(null)} menu={menu(opened)} onEdit={mayEdit ? () => { setOpenId(null); setEditId(opened.id); } : undefined} />}
      {mspOf && <CoverageDialog kind="msp" coverage={mspOf} checks={[]} onClose={() => drop('msp')} onSaved={refresh} />}{dialog && <CoverageDialog kind={dialog.kind} coverage={dialog.coverage} checks={h.checks} onClose={() => setDialog(null)} onSaved={refresh} />}
      {finding && <FindMedicareNumber member={member} onClose={() => setFinding(false)} onAddCoverage={mayAdd ? () => { setFinding(false); add(); } : undefined} />}
      {(reviewing || scanning) && mayScan && <ScanCard key={reviewing ?? 'new'} kind="insurance" memberId={member.id} scanId={reviewing ?? undefined} first={reviewing ? undefined : cards.data?.capture ?? null} onClose={() => (reviewing ? drop('card') : stopScanning())} onSaved={cardSaved} />}
      <RecordForm object="coverage" open={adding && mayAdd} onClose={stopAdding} defaults={defaults} defaultLabels={labels} onSaved={() => refresh()} />
      <RecordForm object="coverage" open={Boolean(editId) && Boolean(editing.data)} record={editing.data} onClose={() => setEditId(null)} onSaved={() => refresh()} />
    </div>
  );
}
