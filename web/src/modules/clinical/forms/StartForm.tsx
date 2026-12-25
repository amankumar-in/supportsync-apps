// Starting a form for a member: pick the form (screening tool, assessment, consent, intake), the
// episode it belongs to, the language and whether staff fill it or the member gets a link.
import { languageName } from '../forms-eval';
import { App, Form, Modal, Radio, Select, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { RecordSelect } from '../../calendar/shared';
import { cPost, errorText, useClinical, useMemberEpisodes, useOnlyCase, useRefreshClinical, type FormRow, type ResponseView } from '../api';
import { TraineeWords } from '../supervision/TraineeAccess';
import { useMeta } from '../../../lib/meta';

export function StartFormModal({ open, onClose, memberId, memberName, formId, formKey, episodeId, hideKeys }: { /** The form by its key, where its ID is not known. */ formKey?: string; open: boolean; onClose: () => void; memberId?: string; memberName?: string | null; formId?: string; episodeId?: string; hideKeys?: string[] }) {
  const navigate = useNavigate();
  const { picklist } = useMeta();
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const chosenMember = Form.useWatch('memberId', form) ?? memberId;
  const chosenFormId = Form.useWatch('formId', form) as string | undefined;
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], open ? '/forms?status=published' : null);
  const episodes = useMemberEpisodes(chosenMember); useOnlyCase(episodes.data, form);
  const startable = (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template' && !(hideKeys ?? []).includes(f.key));
  const byKey = startable.find((f) => f.key === formKey)?.id; useEffect(() => { if (byKey && !form.getFieldValue('formId')) form.setFieldValue('formId', byKey); }, [byKey, form]);
  const chosen = startable.find((f) => f.id === chosenFormId);
  const submit = async () => {
    // A missing answer is shown under its box; there is nothing more to do.
    const v = await form.validateFields().catch(() => null);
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
    <Modal open={open} title={memberName ? `Start form: ${memberName}` : 'Start form'} okText="Start form" onOk={() => void submit()} okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden width={520}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ formId, episodeId, language: 'en', fillSource: 'staff', memberId }}>
        <TraineeWords />
        {!memberId && <Form.Item name="memberId" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><RecordSelect object="member" placeholder="Search members" /></Form.Item>}
        <Form.Item name="formId" label="Form" rules={[{ required: true, message: 'Form is required.' }]}>
          <Select showSearch={{ optionFilterProp: 'label' }} loading={forms.isLoading} placeholder="Select form"
            options={(picklist('form_category')?.options ?? []).filter((o) => o.value !== 'note_template').map(({ value: key, label }) => ({ label, options: startable.filter((f) => f.category === key).map((f) => ({ value: f.id, label: f.name, disabled: Boolean(f.wording_pending || (f.license_confirm_needed && !f.license_confirmed_at)) })) })).filter((g) => g.options.length)} />
        </Form.Item>
        {chosen && (chosen.wording_pending || (chosen.license_confirm_needed && !chosen.license_confirmed_at)) && <Typography.Paragraph type="warning">An administrator must confirm the form license before use.</Typography.Paragraph>}
        {chosen?.description && <Typography.Paragraph type="secondary">{chosen.description}</Typography.Paragraph>}
        <Form.Item name="episodeId" label="Episode">
          <Select allowClear disabled={!chosenMember} loading={Boolean(chosenMember) && episodes.isLoading} placeholder={!chosenMember ? 'Choose a member first' : episodes.data && !episodes.data.length ? 'No episodes' : 'No episode'} notFoundContent="No episodes" options={(episodes.data ?? []).map((e) => ({ value: e.id, label: `${e._name ?? e.number ?? 'Episode'}${e.stage ? ` · ${String(e.stage)}` : ''}` }))} />
        </Form.Item>
        {(chosen?.languages ?? ['en']).length > 1 && <Form.Item name="language" required label="Language"><Radio.Group options={(chosen?.languages ?? ['en']).map((l) => ({ value: l, label: languageName(l) }))} optionType="button" /></Form.Item>}
        <Form.Item name="fillSource" required label="Completed by">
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
