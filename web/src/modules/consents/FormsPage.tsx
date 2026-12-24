// Admin › Consent forms: every form a member can be asked to sign, with the approval of its English and Spanish wording.
// Precedent: Epic's consent form library and Phrase's list of texts by language status.
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { useSize } from '../../ui/size';
import { errorText } from '../clinical/api';
import { STATUS_TAG, useForms, type FormLanguage, type FormRow } from './data';
import { FormEditor } from './FormEditor';

function WordingTag({ form, language }: { form: FormRow; language: FormLanguage }) {
  const w = form.wording[language];
  if (form.state && language === 'english') return <Tag variant="outlined" color="blue">State wording</Tag>;
  if (w.status !== 'missing' && w.blanks.length) return <Tag variant="outlined" color="gold">{w.blanks.length === 1 ? '1 blank to fill' : `${w.blanks.length} blanks to fill`}</Tag>;
  return <Tag variant="outlined" color={STATUS_TAG[w.status].color}>{STATUS_TAG[w.status].label}</Tag>;
}

export function FormsPage() {
  const phone = useSize() === 'phone';
  const { can, option } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const forms = useForms();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const edit = can('setup.customize');
  const addStarters = async () => {
    setBusy(true);
    try { const { added } = await act<{ added: string[] }>('add_starter_consent_forms', {}); void message.success(added.length === 1 ? '1 form added' : `${added.length} forms added`); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <Typography.Title level={1} className="ss-page-title">Consent forms</Typography.Title>
        {edit && (
          <div className="ss-record-actions">
            {Boolean(forms.data?.starters.length) && <Button loading={busy} onClick={() => void addStarters()}>Add starter forms</Button>}
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New consent form</Button>
          </div>
        )}
      </header>
      {forms.error && <Alert type="error" showIcon title={errorText(forms.error)} className="ss-gap-bottom" />}
      <Card>
        <DataTable<FormRow> opens={{ to: (f) => `/admin/consent-forms/${f.key}` }} rowKey="key" loading={forms.isLoading} dataSource={forms.data?.forms ?? []} pagination={false} scroll={{ x: 'max-content' }} cards={['English', 'Spanish']} locale={{ emptyText: 'No consent forms' }}
          columns={([
            { title: 'Form', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, f) => <><strong>{f.name}</strong>{f.number && <Typography.Text type="secondary" className="cn-sub">{f.number} · {f.edition}</Typography.Text>}</> },
            { title: 'Consent type', key: 'type', render: (_, f) => option('consent_type', f.consent_type)?.label ?? (f.key === 'ascmi_revocation' ? 'Revocation' : f.consent_type) },
            { title: 'English', key: 'english', render: (_, f) => <WordingTag form={f} language="english" /> },
            { title: 'Spanish', key: 'spanish', render: (_, f) => <WordingTag form={f} language="spanish" /> },
            { title: 'Consent ends after', key: 'months', render: (_, f) => (f.key === 'ascmi_revocation' ? '' : f.consent_type === 'release_of_information' ? 'Set on each release' : f.valid_months ? (f.valid_months === 12 ? '1 year' : `${f.valid_months} months`) : 'No end date') },
            { title: 'Status', key: 'active', render: (_, f) => (!f.active ? 'Not in use' : f.state || (f.wording.english.status === 'approved' && !f.wording.english.blanks.length) ? 'In use' : 'Not ready') },
          ] as ColumnsType<FormRow>).filter((c) => !phone || ['Form', 'English', 'Spanish'].includes(String(c.title)))} />
      </Card>
      <FormEditor open={creating} view={null} onClose={() => setCreating(false)} onSaved={(key) => { setCreating(false); void navigate(`/admin/consent-forms/${key}`); }} />
    </div>
  );
}
