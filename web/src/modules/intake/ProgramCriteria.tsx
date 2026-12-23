// The agency's own eligibility categories on a referral: each criterion marked met or not, and an override with a reason.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Modal, Segmented } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { formatDate } from '../../lib/format';
import { Section, Status } from '../../ui/Page';

interface View {
  categories: Array<{ name: string; result: 'met' | 'not_met' | 'open'; items: Array<{ key: string; text: string; mark: { met: boolean; byName: string } | null }> }>;
  override: { byName: string; at: string; reason: string } | null; may_override: boolean;
}
const RESULT = { met: ['good', 'Met'], not_met: ['bad', 'Not met'], open: ['none', 'Not checked'] } as const;

export function ProgramCriteria({ referralId, programId, editable }: { referralId: string; programId: string; editable: boolean }) {
  const { message } = App.useApp(); const client = useQueryClient(); const key = ['referral', referralId, 'program-criteria', programId];
  const q = useQuery({ queryKey: key, queryFn: () => act<View>('get_program_criteria', { referral_id: referralId }) });
  const [asking, setAsking] = useState(false); const [reason, setReason] = useState(''); const d = q.data;
  if (!d?.categories.length) return null;
  const run = async (name: string, input: Record<string, unknown>) => {
    try { client.setQueryData(key, await act<View>(name, { referral_id: referralId, ...input })); return true; }
    catch (e) { void message.error((e as Error).message); return false; }
  };
  const open = d.categories.some((c) => c.result !== 'met');
  return (
    <Section title="Program eligibility" extra={editable && open && !d.override && d.may_override && <Button type="link" size="small" onClick={() => setAsking(true)}>Override</Button>}>
      {d.override && <p>Accepted as eligible by {d.override.byName} on {formatDate(d.override.at)}: {d.override.reason}</p>}
      {d.categories.map((c) => (
        <div key={c.name}>
          <p><b>{c.name}</b> <Status tone={RESULT[c.result][0]}>{RESULT[c.result][1]}</Status></p>
          {c.items.map((i) => (
            <div key={i.key} className="ss-gap-bottom">
              <div>{i.text}{i.mark && <span className="ss-empty"> ({i.mark.byName})</span>}</div>
              <Segmented size="small" disabled={!editable} aria-label={i.text} options={[{ value: 'yes', label: 'Met' }, { value: 'no', label: 'Not met' }, { value: 'blank', label: 'Not checked' }]}
                value={i.mark ? (i.mark.met ? 'yes' : 'no') : 'blank'} onChange={(v) => void run('mark_program_criterion', { criterion: i.key, met: v === 'blank' ? null : v === 'yes' })} />
            </div>
          ))}
        </div>
      ))}
      <Modal open={asking} title="Override eligibility" okText="Override" destroyOnHidden onCancel={() => setAsking(false)} okButtonProps={{ disabled: !reason.trim() }}
        onOk={() => void run('override_program_eligibility', { reason }).then((ok) => { if (ok) { setAsking(false); setReason(''); } })}>
        <p><label htmlFor="override-why">Why this referral is eligible</label></p>
        <Input.TextArea id="override-why" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </Section>
  );
}
