// The Coverage place of a member (design/member-pages, coverage): who pays for the care as a card for each plan, the months that a check proved, and the checks. One thing to do over them when
// something is wrong. Precedents: the coverage page of a patient in athenaOne and Tebra (status with its day first), and Availity for the answer of a payer.
import { App, Button, Modal, Select, Skeleton } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { useAsked } from '../../lib/asked';
import { formatClock, formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { AskAdmin } from '../../platform/denied';
import { PlaceActions } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { useSize } from '../../ui/size';
import { AddCoveragePanel } from './AddCoveragePanel';
import { Band, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Panel, type Situation } from '../../ui/Page';
import { CardThumbs } from '../cards/CardThumbs';
import { act, useMemberCards, useOpenScans } from '../cards/data';
import { ScanCard, type CardResult } from '../cards/ScanCard';
import { CheckDrawer } from './CheckDrawer';
import { CoverageDrawer } from './CoverageCard';
import { AskDay, CoverageDialog, type CoverageAsk } from './CoverageDialogs';
import { runCheck, useEligibilityOptions, useEligibilityRefresh, useMemberHistory } from './data';
import { FindMedicareNumber } from './FindMedicareNumber';
import { ManualCheckForm, refusalOf, type Refusal } from './ManualCheckForm';
import { CoveredOn } from './Questions';
import { coverageIsCurrent, coverageName, errorText, paysWords, resultIsActive } from './shared';
import type { CheckStatus, CoverageRow, MemberHistory } from './types';
import { Warnings } from '../members/Warnings';
import '../../styles/member-money.css';
import '../../styles/member.css';
import '../../styles/coverage-member.css';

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
    // One that turned out to need a look-up by hand (it stands in `reasons`) was not checked.
    const done = asked.length - reasons.size - failed.length;
    if (failed.length) message.error(failed.join(' ')); else if (done) message.success(`${done} checked`); if (byHand[0]) setManual(byHand[0], reasons.get(byHand[0].id));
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
  const { current, notActive, stale: old, unsure } = standing(member, history.data, runner.today); const all = history.data.coverage; const stale = old.filter((c) => !unsure.some((x) => x.c.id === c.id)); const nameOf = namedIn(all); const place = memberAddress(member.id, 'coverage');
  const check = (c: CoverageRow, label: string) => (can('eligibility.run') ? <Button size="small" loading={runner.busyId === c.id} onClick={() => void runner.check(c)}>{label}</Button> : undefined);
  const of: Array<Situation | false> = [
    ...history.data.changes.map((c): Situation => ({ tone: c.urgent ? 'bad' : 'warn', task: `coverage_change:${c.id}:decide`, title: `Coverage change to decide: ${changeName(c, all)}`, why: String(c.summary ?? '').split('\n')[0], action: <Link to={`/eligibility/changes/${c.id}`}><Button size="small">Decide</Button></Link> })),
    ...notActive.map((c): Situation => ({ tone: 'bad', title: `${nameOf(c)}: ${String(c.last_verified_result).toLowerCase()} at the last check`, why: `Checked ${formatDate(c.last_verified_on)}. Claims may be denied.`, action: check(c, 'Check again') })),
    ...unsure.map(({ c, k }): Situation => ({ tone: 'warn', title: `${nameOf(c)} did not confirm the coverage`, why: `Checked ${formatDate(tried(k))}.`, action: check(c, 'Check again') })),
    stale.length > 0 && { tone: 'warn', title: 'Eligibility check due', why: `${stale.map((c) => `${nameOf(c)}, ${c.last_verified_on ? `last checked ${formatDate(c.last_verified_on)}` : 'never checked'}`).join('; ')}.`, action: can('eligibility.run') ? <Button size="small" loading={runner.busyId !== null} onClick={() => void runner.checkAll(stale)}>{stale.every((c) => runner.payerOf(c)?.manual) ? 'Record manual check' : 'Check eligibility'}</Button> : undefined },
    ...current.filter((c) => qmb(c, runner.today)).map((): Situation => ({ tone: 'info', title: 'Qualified Medicare Beneficiary: do not bill the member for Medicare cost sharing' })),
    ...history.data.warnings.map((w): Situation => ({ tone: 'warn', title: w.message, action: w.key.startsWith('msp:') && can('coverage.edit') ? <Link to={`${place}&msp=${w.key.slice(4)}`}><Button size="small">Answer</Button></Link> : undefined })),
    !current.length && member.status === 'active' && { tone: 'warn', title: all.length ? 'No coverage in force today' : 'No coverage on file', action: <Link to={place}><Button size="small">Open coverage</Button></Link> },
  ];
  return { of, window: runner.portal };
}

/** How a notice names a coverage: by its payer, and where the member has several of one payer, by the number on the card and whatever else tells them apart. */
function namedIn(all: CoverageRow[]) {
  return (c: CoverageRow) => {
    const name = coverageName(c); const same = all.filter((x) => x.id !== c.id && coverageName(x) === name); if (!same.length) return name;
    const id = c.member_number_text; const twins = same.filter((x) => !id || x.member_number_text === id);
    const since = twins.length > 0 && (c.effective_date ? `since ${formatDate(c.effective_date)}` : 'no start date'); const order = twins.some((x) => x.effective_date === c.effective_date) && paysWords(c.rank).toLowerCase();
    return `${name} (${[id && `ID ${id}`, since, order].filter(Boolean).join(', ')})`;
  };
}
/** The coverage that a change is about, by name. */
function changeName(change: MemberHistory['changes'][number], all: CoverageRow[]) {
  const c = all.find((x) => x.id === change.coverage_id);
  return c ? namedIn(all)(c) : String((change._labels as Record<string, string> | undefined)?.payer_id ?? 'coverage');
}
const qmb = (c: CoverageRow, today: string) => Boolean(c.qmb_from && (!c.qmb_to || c.qmb_to >= today));
/** Which coverages are in force today, the first payer first, and which of them need something. */
function standing(member: RecordRow, h: MemberHistory, today: string) {
  const current = h.coverage.filter((c) => coverageIsCurrent(c, today)).sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9)); const deciding = new Set(h.changes.map((c) => String(c.coverage_id)));
  const notActive = current.filter((c) => !deciding.has(c.id) && c.last_verified_result && !resultIsActive(c.last_verified_result)); /* Nothing is left to verify once the member has died. */ const stale = member.status === 'deceased' ? [] : current.filter((c) => !notActive.includes(c) && h.unverified.includes(c.id));
  // The last try after the last answer brought none: the old answer no longer speaks alone (as the eligibility mark and the menu of the member say it).
  const unsure = current.filter((c) => !deciding.has(c.id) && !notActive.includes(c)).flatMap((c) => {
    const k = h.checks.filter((x) => !x.replaced_by_id && (x.coverage_id ? x.coverage_id === c.id : x.payer_id === c.payer_id)).sort(currentFirst(today))[0];
    return k && UNSURE.includes(k.status) && (!c.last_verified_on || tried(k) >= c.last_verified_on.slice(0, 10)) ? [{ c, k }] : [];
  });
  return { current, notActive, stale, unsure };
}
const UNSURE: CheckStatus[] = ['not_found', 'rejected', 'payer_unavailable', 'error', 'unknown'];
/** What is true today first: the newest date of service, a day still to come last, then the newest run (as the server orders them). */
const currentFirst = (today: string) => (a: MemberHistory['checks'][number], b: MemberHistory['checks'][number]): number => {
  const run = (k: MemberHistory['checks'][number]) => String(k.run_at ?? k.created_at); const day = (k: MemberHistory['checks'][number]) => String(k.service_date ?? run(k)).slice(0, 10);
  return Number(day(a) > today) - Number(day(b) > today) || day(b).localeCompare(day(a)) || run(b).localeCompare(run(a));
};
/** The day a check was run. */
const tried = (k: MemberHistory['checks'][number]) => String(k.run_at ?? k.created_at).slice(0, 10);

export function MemberCoverageTab({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useEligibilityRefresh(); const memberName = String(member._name ?? ''); const called = String(member.preferred_name || member.first_name || 'the member');
  const history = useMemberHistory(member.id); const runner = useCoverageCheck(member.id, memberName); const canRun = can('eligibility.run'); const mayAdd = can('coverage.create'); const mayEdit = can('coverage.edit'); const see = can('coverage.view');
  const [adding, stopAdding, add] = useAsked('coverage'); const [asking, stopAsking, askDay] = useAsked('check'); const [scanning, stopScanning, scan] = useAsked('card');
  const phone = useSize() === 'phone'; const [allFields, setAllFields] = useState(false); const [onDay, setOnDay] = useState(false); const [finding, setFinding] = useState(false); const [openId, setOpenId] = useState<string | null>(null); const [dialog, setDialog] = useState<{ kind: CoverageAsk; coverage: CoverageRow } | null>(null);
  const defaults = useMemo(() => ({ member_id: member.id }), [member.id]); const labels = useMemo(() => ({ member_id: memberName }), [memberName]); const cards = useMemberCards(member.id, see); const waiting = useOpenScans(member.id, see);
  // A photo to review, a coverage to correct, and the questions about who pays first, have addresses of their own: a task, an email or the notice on the first place opens them.
  const [params, setParams] = useSearchParams(); const reviewing = params.get('card'); const setAt = (key: string, value: string | null) => setParams((was) => { const next = new URLSearchParams(was); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true }); const drop = (key: string) => setAt(key, null);
  const mspFirst = history.data?.coverage.filter((c) => c.payer_type?.startsWith('medicare') && coverageIsCurrent(c, runner.today)).sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9))[0];
  const mspRecord = useRecord('coverage', see && mspFirst?.msp_answered_on ? mspFirst.id : undefined);
  const editId = params.get('edit'); const setEditId = (id: string | null) => setAt('edit', id); const editing = useRecord('coverage', mayEdit && editId ? editId : undefined);
  const askedMsp = params.get('msp'); const mspOf = askedMsp ? history.data?.coverage.find((c) => c.id === askedMsp) ?? null : null;
  const cardSaved = (r: CardResult) => { refresh(); if (reviewing) drop('card'); if (scanning) stopScanning(); if (r.checkEligibility && canRun) void message.success('Card saved. Check the coverage next.'); };
  const again = async (c: CoverageRow) => { try { await act('reactivate_coverage', { coverage_id: c.id }); void message.success('In use again'); refresh(); } catch (e) { void message.error(errorText(e, 'This was not saved.')); } };
  if (!can('eligibility_check.view')) return <Panel><Nothing title="Your role cannot see coverage checks"><AskAdmin /></Nothing></Panel>;
  if (history.isLoading || runner.loading) return <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>;
  if (history.error || !history.data) return <Panel><Nothing title="Coverage could not be loaded" action={<Button onClick={() => void history.refetch()}>Try again</Button>}>{errorText(history.error, '')}</Nothing></Panel>;

  const h = history.data; const all = h.coverage; const { current, notActive, stale, unsure: unsureAll } = standing(member, h, runner.today); const past = all.filter((c) => !current.includes(c)); const mayScan = mayAdd || mayEdit;
  const manual = (c: CoverageRow | undefined) => Boolean(runner.payerOf(c)?.manual); const busy = runner.busyId !== null; const checkNow = current.length > 0 && current.every(manual) ? 'Record a check' : 'Check now';
  const provable = (c: CoverageRow) => h.checks.some((k) => k.payer_id === c.payer_id && k.status === 'active' && !k.replaced_by_id);
  const actions = (c: CoverageRow) => { const inUse = (c.status ?? 'active') === 'active'; const live = current.includes(c); return [
    ...(canRun && inUse ? [{ key: 'check', label: manual(c) ? 'Record a check made by hand' : 'Check now', onClick: () => void runner.check(c) }] : []), ...(!manual(c) && inUse && can('eligibility.evidence') ? [{ key: 'hand', label: 'Record a check made by hand', onClick: () => runner.byHand(c) }] : []),
    ...(mayEdit ? [{ key: 'edit', label: 'Edit', onClick: () => setEditId(c.id) }] : []), ...(see && live ? [{ key: 'said', label: 'Member reported a change', onClick: () => setDialog({ kind: 'said', coverage: c }) }] : []), ...(c.payer_type?.startsWith('medicare') && mayEdit ? [{ key: 'msp', label: 'Who pays before Medicare', onClick: () => setDialog({ kind: 'msp', coverage: c }) }] : []),
    ...(mayEdit && canRun && provable(c) ? [{ key: 'ok', label: 'Mark verified', onClick: () => setDialog({ kind: 'confirm', coverage: c }) }] : []), ...(can('document.view') ? [{ key: 'files', label: 'Files', onClick: () => setDialog({ kind: 'files', coverage: c }) }] : []),
    ...(mayEdit ? [{ type: 'divider' as const }, inUse ? { key: 'stop', label: 'Stop using', danger: true, onClick: () => setDialog({ kind: 'stop', coverage: c }) } : { key: 'use', label: 'Use again', onClick: () => void again(c) }] : []),
  ]; };
  const menu = (c: CoverageRow) => <MoreActions label={`Actions for ${coverageName(c)}`} items={actions(c)} />;

  // The one thing to do now, the heaviest first. What else is known stands in one notice under it.
  const card = (waiting.data?.scans ?? []).find((x) => x.kind === 'insurance'); const change = h.changes[0]; const bad = notActive[0];
  // Two or more decisions stand together in one list, the urgent first; a single one is the card over the page.
  const nameOf = namedIn(all); const several = h.changes.length > 1; const changes = [...h.changes].sort((a, b) => Number(b.urgent) - Number(a.urgent));
  // The last try did not get an answer about the coverage: that says nothing about whether it is active.
  const unsure = unsureAll[0]; const medicare = current.find((c) => c.payer_type?.startsWith('medicare'));
  // What was never or not lately checked and is not already said by the band or its own line, by name.
  const due = stale.filter((c) => !unsureAll.some((x) => x.c.id === c.id)); const named = due.length < current.length ? due.map(nameOf).join(' and ') : 'Coverage';
  const doCheck = (list: CoverageRow[], label: string) => canRun && <Button type="primary" loading={busy} onClick={() => void runner.checkAll(list)}>{label}</Button>;
  const lead: ReactNode = several ? null : change ? <Band mark={<Icon name="warning" size={24} />} title={`A change to ${changeName(change, all)} waits for a decision`} actions={<Link to={`/eligibility/changes/${change.id}`}><Button type="primary">Decide</Button></Link>}>{String(change.summary ?? '').split('\n')[0]}</Band>
    : bad ? <Band mark={<Icon name="warning" size={24} />} title={`${nameOf(bad)} says the coverage is not active`} actions={doCheck([bad], 'Check again')}>Checked {formatDate(bad.last_verified_on)}. Claims can be denied. Ask {called} about new coverage, or check again.</Band>
      : !all.length ? <Panel><Nothing sign="shield" title="No coverage on file" action={mayAdd && <div className="mb-acts">{mayScan && <Button onClick={scan}>Scan card</Button>}<Button type="primary" onClick={add}>Add coverage</Button></div>}>Add who pays for the care of {called}. Without coverage nothing can be billed.</Nothing></Panel>
      : !current.length ? <Band title="No coverage is active today" actions={mayAdd && <>{mayScan && <Button onClick={scan}>Scan card</Button>}<Button type="primary" onClick={add}>Add coverage</Button></>}>{`What ended stands below. Ask ${called} about new coverage.`}</Band>
        : card ? <Band mark={<Icon name="camera" size={24} />} title={card.source === 'member_app' ? `${called} sent an insurance card` : 'An insurance card photo is not finished'} actions={mayScan && <Button type="primary" onClick={() => setAt('card', card.id)}>Review card</Button>}>Taken {formatDate(card.taken_at)}. Compare what was read with the picture, then save it.</Band>
          : unsure ? <Band mark={<Icon name="warning" size={24} />} title={unsure.k.status === 'not_found' ? `${nameOf(unsure.c)} could not find ${called}` : `${nameOf(unsure.c)} did not confirm the coverage`} actions={<>{/* A phone has room for two: there the line of that day in the checks below opens the answer. */}{!phone && <Button type="text" onClick={() => runner.open(unsure.k.id)}>Read the answer</Button>}{mayEdit && ['not_found', 'rejected'].includes(unsure.k.status) && <Button onClick={() => setEditId(unsure.c.id)}>Correct the details</Button>}{doCheck([unsure.c], 'Check again')}</>}>Checked {formatDate(tried(unsure.k))}. {unsure.k.reject_fix || (unsure.k.status === 'not_found' ? 'Compare the member ID, name and date of birth with the card.' : 'Whether it is active is not known yet.')}</Band>
            : null;
  // One button asks the payer: where the card over the page already offers it, the head does not offer it again.
  const asked = Boolean(!change && canRun && (bad || (current.length > 0 && !card && unsure)));
  const also: Array<Situation | false> = [
    ...(several ? changes : []).map((c): Situation => ({ tone: c.urgent ? 'bad' : 'warn', task: `coverage_change:${c.id}:decide`, title: `Coverage change to decide: ${changeName(c, all)}`, why: String(c.summary ?? '').split('\n')[0], action: <Link to={`/eligibility/changes/${c.id}`}><Button size="small">Decide</Button></Link> })),
    ...notActive.filter((c) => change || c !== bad).map((c): Situation => ({ tone: 'bad', title: `${nameOf(c)}: not active at the check of ${formatDate(c.last_verified_on)}`, action: canRun && <Button size="small" loading={runner.busyId === c.id} onClick={() => void runner.check(c)}>Check again</Button> })),
    ...unsureAll.filter((x) => x !== unsure || change || bad || card).map(({ c, k }): Situation => ({ tone: 'warn', title: `${nameOf(c)} did not confirm the coverage at the check of ${formatDate(tried(k))}` })),
    due.length > 0 && { tone: 'warn', title: due.some((c) => c.last_verified_on) ? `${named} needs a new check` : `${named} was never checked` },
    ...current.filter((c) => qmb(c, runner.today)).map((): Situation => ({ tone: 'info', title: `Do not bill ${called} for Medicare cost sharing`, why: 'Qualified Medicare Beneficiary: Medi-Cal pays it.' })),
    // The questions about who pays before Medicare have their own card here, with its button.
    ...h.warnings.filter((w) => w.key !== `msp:${medicare?.id}`).map((w): Situation => ({ tone: 'warn', title: w.message, action: w.key.startsWith('msp:') && mayEdit ? <Button size="small" onClick={() => { const c = all.find((x) => x.id === w.key.slice(4)); if (c) setDialog({ kind: 'msp', coverage: c }); }}>Answer</Button> : undefined })),
  ];
  const last = [...current.map((c) => c.last_verified_on?.slice(0, 10)), ...unsureAll.map((x) => tried(x.k))].filter((x): x is string => Boolean(x)).sort().pop();
  const opened = openId ? all.find((c) => c.id === openId) : undefined;
  const photos = (cards.data?.cards ?? []).filter((x) => all.some((c) => c.id === x.coverage_id));
  const aside = Boolean(medicare) || past.length > 0 || photos.length > 0;
  const row = (c: CoverageRow): RowItem => ({ key: c.id, title: coverageName(c), onClick: () => setOpenId(c.id),
    note: `${(c.status ?? 'active') !== 'active' ? 'Not used' : c.effective_date && c.effective_date.slice(0, 10) > runner.today ? 'Starts later' : 'Ended'}. ${formatDate(c.effective_date) || 'No start date'} to ${formatDate(c.end_date) || 'no end date'}` });
  const items = [
    ...(phone && mayAdd && current.length ? [{ key: 'add', label: 'Add coverage', onClick: add }] : []), ...(mayScan && current.length ? [{ key: 'scan', label: 'Scan card', onClick: scan }] : []),
    ...(asked && current.length > 1 ? [{ key: 'now', label: 'Check every plan now', onClick: () => void runner.checkAll(current) }] : []), ...(canRun && current.length ? [{ key: 'day', label: 'Check for another day', onClick: askDay }] : []), ...(h.checks.length ? [{ key: 'on', label: 'Was it active on a day?', onClick: () => setOnDay(true) }] : []), ...(runner.finds ? [{ key: 'find', label: 'Find Medicare number', onClick: () => setFinding(true) }] : []), { key: 'all', label: <Link to={`/eligibility?tab=history&member=${member.id}`}>All eligibility checks</Link> },
  ];

  return (
    <div className="plc-stack cv-place">
      <PlaceActions>
        {!phone && current.length > 0 && <span className="cv-last">{last ? `Last checked ${dayWords(last, runner.today)}` : 'Never checked'}</span>}
        {!phone && mayAdd && current.length > 0 && <Button icon={<Icon name="plus" />} onClick={add}>Add coverage</Button>}
        {canRun && current.length > 0 && !asked && <Button type={lead || several ? 'default' : 'primary'} loading={busy} onClick={() => void runner.checkAll(current)}>{checkNow}</Button>}
        <MoreActions items={items} />
      </PlaceActions>
      {lead && <div className={unsure && !change && !bad && !card ? 'cv-unsure' : undefined}>{lead}</div>}
      <Warnings of={also} />
      <div className={aside ? 'cv' : 'cv is-one'}>
        <div className="cv-col">
          {current.length > 0 && <div className="cv-plans">{current.map((c) => <PlanCard key={c.id} c={c} firstOpen={Boolean(medicare && !medicare.msp_answered_on)} unsure={unsureAll.some((x) => x.c.id === c.id)} onOpen={() => setOpenId(c.id)} />)}</div>}
          {h.checks.length > 0 && <Checks h={h} today={runner.today} onOpen={runner.open} />}
        </div>
        {aside && <div className="cv-col">
          {medicare && <section className="pg-panel" aria-label="Who pays before Medicare">
            <header><h2>Who pays before Medicare</h2></header>
            <p className="cv-quiet">Whether another insurance, such as a job plan or an accident claim, has to pay before Medicare.</p>
            <p className="cv-quiet">{medicare.msp_answered_on ? `Answered ${formatDate(medicare.msp_answered_on)} by ${medicare.msp_answers?.answered_by ?? 'the member'}` : 'Not answered yet'}</p>
            {medicare.msp_answered_on && mspAnswer(mspRecord.data) && <p><b>{mspAnswer(mspRecord.data)}</b></p>}
            {mayEdit && <div className="mb-acts"><Button onClick={() => setDialog({ kind: 'msp', coverage: medicare })}>{medicare.msp_answered_on ? 'Edit' : 'Answer'}</Button></div>}
          </section>}
          {photos.length > 0 && <section className="pg-panel" aria-label="Insurance card"><header><h2>Insurance card</h2></header>{photos.map((x) => <CardThumbs key={x.coverage_id} card={x} />)}</section>}
          {past.length > 0 && <section className="pg-panel" aria-label="Ended or not used"><header><h2>Ended or not used</h2></header><Rows label="Ended or not used" items={past.map(row)} /></section>}
        </div>}
      </div>
      {runner.portal}
      {asking && current.length > 0 && canRun && runner.today && <AskDay memberId={member.id} list={current} today={runner.today} onClose={stopAsking} onAsk={(c, on) => void runner.check(c, on)} onByHand={can('eligibility.evidence') ? (c, on) => runner.byHand(c, on) : undefined} />}
      {onDay && <Modal open title="Was it active on a day?" footer={<Button onClick={() => setOnDay(false)}>Close</Button>} onCancel={() => setOnDay(false)}><CoveredOn memberId={member.id} onOpen={(id) => { setOnDay(false); runner.open(id); }} /></Modal>}
      {opened && <CoverageDrawer c={opened} live={current.includes(opened)} card={cards.data?.cards.find((x) => x.coverage_id === opened.id)} open={(id) => { setOpenId(null); runner.open(id); }} onClose={() => setOpenId(null)} menu={menu(opened)} onEdit={mayEdit ? () => { setOpenId(null); setEditId(opened.id); } : undefined} />}
      {mspOf && <CoverageDialog kind="msp" coverage={mspOf} checks={[]} onClose={() => drop('msp')} onSaved={refresh} />}{dialog && <CoverageDialog kind={dialog.kind} coverage={dialog.coverage} checks={h.checks} onClose={() => setDialog(null)} onSaved={refresh} />}
      {finding && <FindMedicareNumber member={member} onClose={() => setFinding(false)} onAddCoverage={mayAdd ? () => { setFinding(false); add(); } : undefined} />}
      {(reviewing || scanning) && mayScan && <ScanCard key={reviewing ?? 'new'} kind="insurance" memberId={member.id} scanId={reviewing ?? undefined} first={reviewing ? undefined : cards.data?.capture ?? null} onClose={() => (reviewing ? drop('card') : stopScanning())} onSaved={cardSaved} />}
      {adding && mayAdd && !allFields && <AddCoveragePanel memberId={member.id} nextRank={Math.min(3, current.length + 1)} mayPhoto={mayScan} mayCheck={canRun} onAllFields={() => setAllFields(true)} onClose={stopAdding}
        onSaved={(made, scanId, check) => { stopAdding(); refresh(); if (scanId) setAt('card', scanId); if (check) void runner.check(made as unknown as CoverageRow); }} />}
      <RecordForm object="coverage" open={adding && mayAdd && allFields} onClose={() => { setAllFields(false); stopAdding(); }} defaults={defaults} defaultLabels={labels} onSaved={() => { setAllFields(false); refresh(); }} />
      <RecordForm object="coverage" open={Boolean(editId) && Boolean(editing.data)} record={editing.data} onClose={() => setEditId(null)} onSaved={() => refresh()} />
    </div>
  );
}

/** What the answers come to, from what this person may see of the coverage: nothing where it is hidden from them. */
function mspAnswer(record: RecordRow | undefined): string | null {
  const answers = (record?.msp_answers as { answers?: Record<string, string> } | undefined)?.answers; const values = answers && typeof answers === 'object' ? Object.values(answers) : [];
  if (record?.medicare_secondary === true || values.includes('yes')) return 'Another insurance pays before Medicare';
  if (!values.length) return null;
  return values.includes('unknown') ? 'Not known whether another insurance pays first' : 'No other insurance pays before Medicare';
}
const dayWords = (value: string, today: string) => (value.slice(0, 4) === today.slice(0, 4) ? formatDate(value).replace(/, \d{4}$/, '') : formatDate(value));
const planKind = (c: CoverageRow) => {
  if (c.payer_type?.startsWith('medi_cal')) return c.plan_name ?? 'Medi-Cal';
  const parts = [c.part_a_start && !c.part_a_end && 'A', c.part_b_start && !c.part_b_end && 'B'].filter(Boolean);
  return c.plan_name ?? (parts.length ? `Part${parts.length > 1 ? 's' : ''} ${parts.join(' and ')}` : null);
};
/** One plan, as its card: whether it is active, the number on it, since when and who pays when. A press opens every detail. */
function PlanCard({ c, unsure, firstOpen, onOpen }: { c: CoverageRow; unsure: boolean; firstOpen: boolean; onOpen: () => void }) {
  const { message } = App.useApp(); const said = c.last_verified_result; const on = !unsure && said ? resultIsActive(said) : null;
  // A payer named with its contractor in brackets reads on two lines: the plan, and who runs it below. So the cards of two plans line up.
  const split = /^(.+?)\s*\((.+)\)$/.exec(coverageName(c)); const title = split ? split[1] : coverageName(c); const kind = [planKind(c), split?.[2]].filter(Boolean).join(', ');
  const copy = () => { void navigator.clipboard.writeText(c.member_number_text!).then(() => message.success('Member ID copied'), () => message.error('Could not copy.')); };
  return (
    <article className={c.payer_type?.startsWith('medi_cal') ? 'cv-plan is-medi-cal' : 'cv-plan'}>
      <header>
        <div><h2><button type="button" onClick={onOpen}>{title}</button></h2>{kind && <p>{kind}</p>}</div>
        <span className={on === true ? 'cv-state is-on' : on === false ? 'cv-state is-off' : 'cv-state'}>{on === true && <Icon name="check" size={16} />}{unsure ? 'Not confirmed' : on === null ? 'Not checked' : on ? 'Active' : 'Not active'}</span>
      </header>
      {c.member_number_text && <div className="cv-number"><small>Member ID</small><span><b>{c.member_number_text}</b><Button type="text" shape="circle" icon={<Icon name="copy" />} aria-label="Copy the member ID" onClick={copy} /></span></div>}
      <footer><span>{c.effective_date ? `Since ${formatDate(c.effective_date)}` : ''}</span>{on !== false && <span>{paysWords(c.rank)}{firstOpen && Number(c.rank) === 1 ? ', not confirmed' : ''}</span>}</footer>
      {c.imported_unverified && <p>Imported, not verified</p>}
    </article>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The year as its months, each proved by a check or not, and the checks under it, one line for a day. */
function Checks({ h, today, onOpen }: { h: MemberHistory; today: string; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const live = h.checks.filter((k) => !k.replaced_by_id); const dayOf = (k: (typeof h.checks)[number]) => String(k.service_date ?? k.run_at ?? k.created_at).slice(0, 10);
  const years = [...new Set([today.slice(0, 4), ...live.map((k) => dayOf(k).slice(0, 4))])].sort().reverse();
  const [year, setYear] = useState(today.slice(0, 4));
  // Of one payer only the answer for the newest date of service counts, and of one date the newest try: an older "active" never stands for a later one that brought none.
  const newest = (list: typeof live) => [...list].sort(currentFirst(today)).filter((k, i, all) => all.findIndex((x) => x.payer_id === k.payer_id) === i);
  const month = (i: number) => { const of = newest(live.filter((k) => dayOf(k).startsWith(`${year}-${String(i + 1).padStart(2, '0')}`))); return of.some((k) => UNSURE.includes(k.status)) ? 'unsure' : of.some((k) => k.status === 'active') ? 'on' : of.some((k) => k.status === 'inactive') ? 'off' : null; };
  const upTo = year === today.slice(0, 4) ? Number(today.slice(5, 7)) : 12;
  const every = Array.from({ length: upTo }, (_, i) => month(i)).every((m) => m === 'on');
  // Three or more months without a check are named in one line, not drawn as empty boxes.
  const empty = MONTHS.map((_, i) => i).filter((i) => i < upTo && !month(i)); const named = empty.length >= 3;
  const spans = empty.reduce<number[][]>((out, i) => { const last = out[out.length - 1]; if (last && last[1] === i - 1) last[1] = i; else out.push([i, i]); return out; }, []).map(([a, b]) => (a === b ? MONTHS[a!] : `${MONTHS[a!]} to ${MONTHS[b!]}`)).join(', ');
  const days = [...new Set(h.checks.map(tried))].sort().reverse();
  const line = (day: string) => {
    const of = h.checks.filter((k) => tried(k) === day); const good = newest(of.filter((k) => !k.replaced_by_id));
    const names = (s: typeof of) => [...new Set(s.map((k) => (k.payer_name ?? 'No payer').replace(/\s*\(.*\)$/, '').replace(/^Medicare Part [A-D]$/, 'Medicare')))].join(' and ');
    const on = good.filter((k) => k.status === 'active'); const off = good.filter((k) => k.status !== 'active');
    const words = !good.length ? `${names(of)}, corrected` : [on.length && `${names(on)} active`, off.length && `${names(off)} ${off[0]!.status === 'inactive' ? 'not active' : 'not confirmed'}`].filter(Boolean).join(', ');
    const k = good[0] ?? of[0]!; const other = k.service_date && String(k.service_date).slice(0, 10) !== day ? `, for ${formatDate(k.service_date).replace(/, \d{4}$/, '')}` : ''; const who = k.run_by_name ?? (k.run_by ? 'Former user' : 'Automatic');
    return (
      <li key={day}><button type="button" onClick={() => onOpen(k.id)}>
        <time>{formatDate(day)}</time><b className={off.length ? 'is-off' : undefined}>{words}{other}</b><span>{who}, {formatClock(k.run_at ?? k.created_at)}</span><Icon name="right" size={16} />
      </button></li>
    );
  };
  return (
    <section className="pg-panel cv-months" aria-label="Checks">
      <header>
        <h2>{every ? `Covered every month of ${year}` : `Coverage checks of ${year}`}</h2>
        {years.length > 1 && <Select aria-label="Year" variant="borderless" popupMatchSelectWidth={false} value={year} onChange={setYear} options={years.map((y) => ({ value: y, label: y }))} />}
      </header>
      <ol>{MONTHS.map((name, i) => { const m = month(i); if (named && !m) return null; return (
        <li key={name} className={m ? `is-${m}` : undefined}><span>{m === 'on' ? <Icon name="check" size={16} /> : m === 'off' ? <Icon name="close" size={16} /> : m === 'unsure' ? <Icon name="warning" size={16} /> : null}</span><small>{name}</small><em className="ss-sr-only">{m === 'on' ? 'Active' : m === 'off' ? 'Not active' : m === 'unsure' ? 'Not confirmed' : 'Not checked'}</em></li>
      ); })}</ol>
      {named && <p className="cv-quiet">No check in {spans}.</p>}
      <ul>{(all ? days : days.slice(0, 3)).map(line)}</ul>
      {days.length > 3 && <Button type="link" className="cv-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${days.length}`}</Button>}
    </section>
  );
}
