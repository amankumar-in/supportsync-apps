// The programs that come ready with SupportSync: chosen from a list, with how much of the statewide rules has been researched (precedent: the program templates of a care
// management platform and Salesforce's sample apps). It stands in the menu of the list of programs, beside adding an empty one.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Form, Input, Skeleton } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { count } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Nothing, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { Ask } from './Ask';
import { need } from './FormPanel';

interface Starter { type: string; name: string; about: string; research: 'researched' | 'partly' | 'not_researched'; research_label: string; tasks: number; closing_steps: number; has: string | null }

export function StarterPrograms() {
  const { can } = useMeta(); const [open, setOpen] = useState(false);
  if (!can('program.create')) return null;
  return <><Button onClick={() => setOpen(true)}>Add starter program</Button>{open && <Catalog onClose={() => setOpen(false)} />}</>;
}

function Catalog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate(); const [chosen, setChosen] = useState<Starter | null>(null);
  const q = useQuery({ queryKey: ['program', 'starters'], queryFn: () => act<{ programs: Starter[] }>('list_starter_programs', {}) });
  if (chosen) return (
    <Ask title="Add starter program" ok="Add starter program" done="Program added" initial={{ name: chosen.has ? undefined : chosen.name }} onClose={() => setChosen(null)}
      run={async (v) => { const r = await act<{ id: string }>('add_starter_program', { type: chosen.type, name: v.name }); onClose(); navigate(`/o/program/${r.id}`); }}>
      <p className="pr-lead">{chosen.about}</p>
      <p className="pr-lead">It comes with {count(chosen.tasks, 'task template')} and a closing checklist. Its health plan rules start empty.</p>
      {chosen.has && <p className="pr-lead">You already have {chosen.has}. Give this one another name.</p>}
      <Form.Item name="name" label="Program name" rules={need('Program name')}><Input maxLength={200} /></Form.Item>
    </Ask>
  );
  return (
    <Drawer open size={640} title="Starter programs" onClose={onClose}>
      {q.isLoading ? <Skeleton active /> : q.error || !q.data ? <Nothing title="The programs could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : (
        <DataTable<Starter> rowKey="type" dataSource={q.data.programs} pagination={false} opens={{ run: setChosen }} cards={['research', 'has']} columns={[
          { title: 'Program', key: 'name', render: (_, r) => <><b>{r.name}</b><small className="pr-sub">{r.about}</small></> },
          { title: 'Statewide rules', key: 'research', width: 170, render: (_, r) => <Status tone={r.research === 'researched' ? 'good' : r.research === 'partly' ? 'warn' : 'none'}>{r.research_label}</Status> },
          { title: 'At your agency', key: 'has', width: 130, render: (_, r) => (r.has ? 'Added' : null) },
        ]} />
      )}
    </Drawer>
  );
}
