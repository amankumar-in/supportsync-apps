// A step that needs a second person when nobody else may decide it: said where the step is, and whoever manages roles names somebody in place.
// Precedent: the approver setup of the leading accounting packages.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { searchBox } from '../../ui/Choose';
import { Notice, type Situation } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText } from './shared';

export type SecondStep = 'write_off' | 'member_refund' | 'card_refund' | 'payer_refund' | 'setup_change' | 'exception' | 'overpayment' | 'overpayment_return' | 'month' | 'till' | 'service_funding' | 'funding_flag' | 'route' | 'claim';
interface Deciders { needed: boolean; others: string[]; right: string; can_give: boolean; people: Array<{ user_id: string; name: string; role: string; also: string[] }> }

/** For a page that has a Notice already: the line for it, or null while somebody else can decide. `askedBy`: who asked, when it is not the person signed in. */
export function useSecondPerson(step: SecondStep, on = true, askedBy?: string | null): Situation | null {
  const q = useQuery({ queryKey: ['billing', 'who-can-decide', step, askedBy ?? null], queryFn: () => act<Deciders>('who_can_decide', { step, ...(askedBy ? { asked_by: askedBy } : {}) }), enabled: on }); const d = q.data;
  if (!on || !d?.needed || d.others.length) return null;
  return { tone: 'warn', title: step === 'month' ? 'No one else can reopen this month' : step === 'till' ? 'No one else can reopen this till' : 'No one else can approve this', why: <Way step={step} d={d} /> };
}
/** The same inside a dialog that asks for approval. */
export function SecondPerson({ step }: { step: SecondStep }) { return <Notice of={[useSecondPerson(step)]} />; }

function Way({ step, d }: { step: SecondStep; d: Deciders }) {
  const { can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [who, setWho] = useState<string | null>(null); const [busy, setBusy] = useState(false); const person = d.people.find((p) => p.user_id === who);
  if (!d.can_give) return <>An administrator can give another person the “{d.right}” permission.</>;
  if (!d.people.length) return <>You’re the only user. {can('setup.users') ? <Link to="/workforce/staff">Add a second person</Link> : 'Add a second person'} who approves these actions.</>;
  const give = async () => { setBusy(true); try { const r = await act<{ name: string }>('name_second_person', { step, user_id: who }); message.success(`${r.name} can approve now`); await client.invalidateQueries(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <span className="bl-second">
      <span>Give someone the “{d.right}” permission.</span>
      <span className="bl-row"><Select aria-label="Second person" placeholder="Select a person" value={who} onChange={setWho} showSearch={searchBox(d.people.length)} options={d.people.map((p) => ({ value: p.user_id, label: `${p.name}, ${p.role}` }))} /><Button disabled={!who} loading={busy} onClick={() => void give()}>Grant permission</Button></span>
      {person && person.also.length > 0 && <span>Everyone with the {person.role} role gets it, including {person.also.join(', ')}.</span>}
    </span>
  );
}
