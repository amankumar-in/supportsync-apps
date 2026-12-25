// "Add a health plan" beside New on the list of payers: the Medi-Cal plans the product knows, searched by name, so a new agency does not type them.
// Precedent: the payer search of a clearinghouse enrollment screen, and our own starter programs (programs/StarterPrograms.tsx).
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Select } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { Ask } from '../programs/Ask';

interface Plan { id: string; name: string; short_name: string; payer_id: string | null }

export function KnownPlans() {
  const { can } = useMeta(); const [open, setOpen] = useState(false);
  if (!can('payer.create')) return null;
  return <><Button onClick={() => setOpen(true)}>Add a health plan</Button>{open && <Choose onClose={() => setOpen(false)} />}</>;
}

function Choose({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate(); const q = useQuery({ queryKey: ['payer', 'known-plans'], queryFn: () => act<{ plans: Plan[] }>('list_known_plans', {}) });
  const plans = q.data?.plans ?? [];
  return (
    <Ask title="Add a health plan" ok="Add health plan" done="Health plan added" onClose={onClose}
      run={async (v) => { const r = await act<{ id: string }>('add_known_plan', { plan_id: v.plan_id }); onClose(); navigate(`/o/payer/${r.id}`); }}>
      <Form.Item name="plan_id" label="Health plan" extra="Name and type are filled in. Its IDs, connection and contract are recorded on the payer." rules={[{ required: true, message: 'Health plan is required.' }]}>
        <Select showSearch={{ optionFilterProp: 'label' }} loading={q.isLoading} placeholder="Search Medi-Cal plans" options={plans.map((p) => ({ value: p.id, label: p.payer_id ? `${p.name} (already a payer)` : p.name, disabled: Boolean(p.payer_id) }))} />
      </Form.Item>
    </Ask>
  );
}
