// The plan on one page: what will be set up, with the reason for each line. Lines can be taken out. One button does it.
import { keepPreviousData } from '@tanstack/react-query';
import { Button, Checkbox, Space } from 'antd';
import { Link } from 'react-router';
import { count, formatDate } from '../../lib/format';
import { PasskeysCard } from '../../modules/setup/PasskeysCard';
import { TwoStepCard } from '../../modules/setup/TwoStepCard';
import { Columns, Facts, Fold, Notice, Section, Side, Status } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { QueryState } from '../bits';
import { LeftList, WHO, type Draft, type Party } from './SetupReceipt';

interface Line { key: string; group: 'package' | 'sets' | 'plans' | 'rules' | 'steps' | 'answers'; title: string; why: string; out: boolean; mayLeave: boolean; due?: string | null; who?: Party; parts?: string[]; notConfirmed?: string[] }
interface Plan { package: { name: string; missing: string[] }; lines: Line[]; roles: Array<{ role: string; name: string; why: string }>; left: Array<{ who: Party; title: string; due: string | null }>; notes: string[]; startOn: string | null }
const GROUPS: Array<[Line['group'], string]> = [['package', 'Agency and package'], ['sets', 'Setup packs'], ['plans', 'Health plans'], ['rules', 'Rules'], ['steps', 'Extra onboarding steps'], ['answers', 'Questionnaire']];

export function SetupPlanStep({ id, version, open, real, leftOut, busy, onLeave, onStep, onSetup }: { id: string; version: number; open: Draft['open']; real: boolean; leftOut: string[]; busy: boolean; onLeave: (keys: string[]) => void; onStep: (n: number) => void; onSetup: () => void }) {
  const query = useConsole<{ plan: Plan }>(['guided-setup', id, 'plan', version], `/api/console/guided-setup/${id}/plan`, { placeholderData: keepPreviousData }); const me = useOperator(real).data; const before = real ? me?.beforeReal : undefined; const work = useConsole<Draft>(['guided-setup', id, 'work'], `/api/console/guided-setup/${id}`, { enabled: busy, refetchInterval: 1500, gcTime: 0 }).data?.parts.find((p) => p.state === 'running')?.title; const stopped = Boolean(before?.papers || before?.twoStep);
  if (open.length) return <Notice of={open.map((q) => ({ tone: 'warn' as const, title: q.text, action: <Button size="small" onClick={() => onStep(q.step)}>Answer</Button> }))} />;
  return (
    <QueryState query={query}>{({ plan }) => (
      <Columns side={<>
        <Side title="Dates"><Facts items={[['Start date', formatDate(plan.startOn) || 'None'], ['Package', plan.package.name]]} /></Side>
        <Side title="People needed"><ul className="pc-plain">{plan.roles.map((r) => <li key={r.role}>{r.name}: {r.why}</li>)}</ul></Side>
        {plan.left.length > 0 && <Side title="What the agency does"><LeftList left={plan.left.filter((x) => x.who !== 'supportsync')} /></Side>}
      </>}>
        <Notice of={[before?.papers && { tone: 'bad', title: before.papers, action: <Link to="/console/operators">Open Operators</Link> }, before?.twoStep && { tone: 'bad', title: before.twoStep }, ...plan.notes.map((title) => ({ tone: 'info' as const, title }))]} />
        {before?.twoStep && <div className="ss-gap-bottom">{me?.twoStep.passkeys && <PasskeysCard />}<TwoStepCard /></div>}
        {GROUPS.map(([group, title]) => { const lines = plan.lines.filter((l) => l.group === group); return lines.length > 0 && <Section key={group} title={title} count={lines.filter((l) => !l.out).length}><ul className="pc-setup-lines">{lines.map((l) => <PlanRow key={l.key} line={l} out={leftOut.includes(l.key)} busy={busy} onPick={(on) => onLeave(on ? leftOut.filter((k) => k !== l.key) : [...leftOut, l.key])} />)}</ul></Section>; })}
        <Space className="ss-gap-top" wrap><Button disabled={busy} onClick={() => onStep(3)}>Back</Button><Button type="primary" loading={busy} disabled={stopped || query.isPlaceholderData} onClick={onSetup}>Set up agency</Button>{busy && <span role="status">{work ? `Setting up: ${work}` : 'Setting up'}</span>}</Space>
      </Columns>
    )}</QueryState>
  );
}

function PlanRow({ line: l, out, busy, onPick }: { line: Line; out: boolean; busy: boolean; onPick: (on: boolean) => void }) {
  const open = l.notConfirmed?.length ?? 0; const sure = l.parts?.length ?? 0;
  return (
    <li className={out ? 'is-out' : undefined}>
      {l.mayLeave ? <Checkbox checked={!out} disabled={busy} onChange={(e) => onPick(e.target.checked)}>{l.title}</Checkbox> : <span>{l.title}</span>}
      <div className="pc-setup-why"><span>{l.why}</span>{l.due && <span>Due {formatDate(l.due)}</span>}{l.who && <span>{WHO[l.who]}</span>}{open > 0 && <Status tone="warn">Not confirmed</Status>}</div>
      {(sure > 0 || open > 0) && <Fold title={[sure && count(sure, 'item'), open && `${open} not confirmed`].filter(Boolean).join(', ')}><ul className="pc-plain">{l.parts?.map((x) => <li key={x}>{x}</li>)}{l.notConfirmed?.map((x) => <li key={x}>{x}: Not confirmed</li>)}</ul></Fold>}
    </li>
  );
}
