// Starting a form for a member: pick the form (screening tool, assessment, consent, intake), the
// episode it belongs to, the language and whether staff fill it or the member gets a link.
import { App, Form, Modal, Radio, Select, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { RecordSelect } from '../../calendar/shared';
import { cPost, errorText, useClinical, useMemberEpisodes, useRefreshClinical, type FormRow, type ResponseView } from '../api';
import { CATEGORY_LABELS } from '../builder/defs';
import '../../../styles/assessment.css';

export function StartFormModal({ open, onClose, memberId, memberName, formId, episodeId, hideKeys }: { open: boolean; onClose: () => void; memberId?: string; memberName?: string | null; formId?: string; episodeId?: string; hideKeys?: string[] }) {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const chosenMember = Form.useWatch('memberId', form) ?? memberId;
  const chosenFormId = Form.useWatch('formId', form) as string | undefined;
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], open ? '/forms?status=published' : null);
  const episodes = useMemberEpisodes(chosenMember);
  const startable = (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template' && !(hideKeys ?? []).includes(f.key));
  const chosen = startable.find((f) => f.id === chosenFormId);
  // With one episode there is nothing to choose: it is filled in.
  const only = episodes.data?.length === 1 ? episodes.data[0]!.id : undefined;
  useEffect(() => { if (open && only && !form.getFieldValue('episodeId')) form.setFieldValue('episodeId', only); }, [open, only, form]);
  const submit = async () => {
    const v = await form.validateFields().catch(() => null); // A missing answer is said at its field.
    if (!v) return;
    setBusy(true);
    try {
      const view = await cPost<ResponseView>('/responses', { formId: v.formId, memberId: v.memberId ?? memberId, episodeId: v.episodeId, language: v.language, fillSource: v.fillSource });
      refresh();
      onClose();
      if (v.fillSource === 'member') navigate(`/forms/responses/${view.response.id}?send=1`);
      else navigate(`/forms/responses/${view.response.id}`);
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Start form" okText="Start form" onOk={() => void submit()} okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden width={520}>
      {memberName && <p className="rs-for">For <strong>{memberName}</strong></p>}
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ formId, episodeId, language: 'en', fillSource: 'staff', memberId }}>
        {!memberId && <Form.Item name="memberId" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><RecordSelect object="member" placeholder="Search members" /></Form.Item>}
        <Form.Item name="formId" label="Form" rules={[{ required: true, message: 'Form is required.' }]}>
          <Select showSearch={{ optionFilterProp: 'label' }} loading={forms.isLoading} placeholder="Select form"
            options={Object.entries(CATEGORY_LABELS).filter(([k]) => k !== 'note_template').map(([key, label]) => ({ label, options: startable.filter((f) => f.category === key).map((f) => { const why = f.wording_pending ? 'wording not loaded' : f.license_confirm_needed && !f.license_confirmed_at ? 'license not confirmed' : null; return { value: f.id, label: why ? `${f.name} (${why})` : f.name, disabled: Boolean(why) }; }) })).filter((g) => g.options.length)} />
        </Form.Item>
        {chosen && (chosen.wording_pending || (chosen.license_confirm_needed && !chosen.license_confirmed_at)) && <Typography.Paragraph type="warning">An administrator must confirm the form license before use.</Typography.Paragraph>}
        {chosen?.description && <Typography.Paragraph type="secondary">{chosen.description}</Typography.Paragraph>}
        <Form.Item name="episodeId" label="Episode (optional)">
          <Select allowClear placeholder="No episode" notFoundContent={chosenMember ? "No episodes" : "Select a member first"} options={(episodes.data ?? []).map((e) => ({ value: e.id, label: `${e._name ?? e.number ?? 'Episode'}${e.stage ? ` · ${String(e.stage)}` : ''}` }))} />
        </Form.Item>
        {(chosen?.languages ?? ['en']).length > 1 && <Form.Item name="language" label="Language"><Radio.Group options={(chosen?.languages ?? ['en']).map((l) => ({ value: l, label: l === 'es' ? 'Spanish' : 'English' }))} optionType="button" /></Form.Item>}
        <Form.Item name="fillSource" label="Completed by">
          <Radio.Group className="cl-stack-radio">
            <Radio value="staff">Staff</Radio>
            <Radio value="staff_assisted">Staff with member</Radio>
            {(chosen?.who_may_fill ?? ['staff', 'member']).includes('member') && <Radio value="member">Member (send link)</Radio>}
          </Radio.Group>
        </Form.Item>
      </Form>
    </Modal>
  );
}
