// Admin › Security › Member access: whether staff see only the cases of the programs they work in (platform/program-limit.ts).
import { useQuery } from '@tanstack/react-query';
import { App, Skeleton, Switch, Typography } from 'antd';
import { useState } from 'react';
import { act } from '../cards/data';
import { Section } from '../../ui/Page';
import { Stopped } from '../../platform/Stopped';

export function ProgramAccess() {
  const { modal, message } = App.useApp(); const [saving, setSaving] = useState(false);
  const q = useQuery({ queryKey: ['program-access'], queryFn: () => act<{ apart: boolean }>('get_program_access', {}) });
  if (q.error) return <Stopped kind="refused" />;
  if (!q.data) return <Skeleton active />;
  const set = (apart: boolean) => modal.confirm({
    title: apart ? 'Keep programs apart?' : 'Stop keeping programs apart?',
    content: apart ? 'Staff will see only the cases of the programs they work in. Members whose cases are all in other programs will no longer appear for them.' : 'Staff will see cases of every program their role reaches.',
    okText: apart ? 'Keep programs apart' : 'Stop keeping apart',
    onOk: async () => {
      setSaving(true);
      try { await act('set_program_access', { apart }); void message.success('Saved'); await q.refetch(); }
      catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
      finally { setSaving(false); }
    },
  });
  return (
    <Section title="Programs">
      <p><Switch id="programs-apart" checked={q.data.apart} loading={saving} onChange={set} /> <label htmlFor="programs-apart">Keep programs apart</label></p>
      <p><Typography.Text type="secondary">When on, a case opens to the staff of its program and of the case. Administrators, the privacy officer and billing see every program. Emergency access still works.</Typography.Text></p>
    </Section>
  );
}
