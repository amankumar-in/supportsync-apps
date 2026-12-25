// What the payer is asked about when coverage is verified from this appointment (the 270 service type code).
import { useQuery } from '@tanstack/react-query';
import { Form, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useCalActions } from './actions';
import { calendarApi, openedAs } from './api';
import type { CalEvent } from './types';

export function ServiceTypeDialog({ event, onClose }: { event: CalEvent; onClose: () => void }) {
  const actions = useCalActions();
  const options = useQuery({ queryKey: ['eligibility', 'options'], queryFn: () => api<{ serviceTypes: Array<{ value: string; label: string }> }>('/api/eligibility/options') });
  const [code, setCode] = useState<string | undefined>(event.eligibility_service_type ?? undefined);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const done = await actions.run({ request: (extra) => calendarApi.update(event.instance_id, { eligibility_service_type: code ?? null }, { ...extra, ...openedAs(event, { eligibility_service_type: code }) }), done: 'Service type changed' });
    setBusy(false);
    if (done) onClose();
  };
  return (
    <Modal open centered width={440} title="Eligibility service type" okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      <Form layout="vertical">
        <Form.Item label="Service type" htmlFor="appointment-service-type">
          <Select id="appointment-service-type" className="ss-full" allowClear placeholder="The payer’s usual one" value={code} onChange={setCode} loading={options.isLoading}
            showSearch={{ optionFilterProp: 'label' }} options={(options.data?.serviceTypes ?? []).map((o) => ({ value: o.value, label: `${o.value} · ${o.label}` }))} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
