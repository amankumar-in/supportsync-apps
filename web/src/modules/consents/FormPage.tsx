// One consent form: its English text, and its Spanish translation line by line beside the English. Precedent: Phrase and
// Crowdin (source on the left, translation on the right, approval per language). The software never translates.
import { EditOutlined, MoreOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Dropdown, Form, Input, Modal, Radio, Skeleton, Tabs, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { MergeEditor } from '../documents/merge/MergeEditor';
import { act } from '../cards/data';
import { errorText, useToday } from '../clinical/api';
import { LoadError } from '../clinical/shared';
import { CONSENT_FIELDS, LANGUAGE_NAME, STATUS_TAG, useForm1, type FormLanguage, type FormView } from './data';
import { FillBlanks } from './FillBlanks';
import { FormEditor } from './FormEditor';
import { Back } from '../../ui/Page';

function ApproveDialog({ view, language, onClose }: { view: FormView; language: FormLanguage | null; onClose: () => void }) {
  const { message } = App.useApp();
  const today = useToday();
  const [form] = Form.useForm<{ approved_by: string; approved_on: string }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (v: { approved_by: string; approved_on: string }) => {
    setBusy(true); setProblem(null);
    try { await act('approve_consent_wording', { form_key: view.form.key, language, ...v }); void message.success('Approval recorded'); onClose(); }
    catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(language)} title={language ? `Record approval of the ${LANGUAGE_NAME[language]} wording` : ''} okText="Record approval" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden afterClose={() => setProblem(null)}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" preserve={false} initialValues={{ approved_on: today }} onFinish={(v) => void save(v)}>
        <Form.Item name="approved_by" label="Approved by" extra="Name and title, for example the agency’s attorney." rules={[{ required: true, whitespace: true, message: 'Approved by is required.' }]}><Input maxLength={160} autoComplete="off" /></Form.Item>
        <Form.Item name="approved_on" label="Date approved" rules={[{ required: true, message: 'Date approved is required.' }]}><DateInput /></Form.Item>
      </Form>
    </Modal>
  );
}

function StatusLine({ view, language, onApprove, onFill }: { view: FormView; language: FormLanguage; onApprove?: () => void; onFill?: () => void }) {
  const w = view.form.wording[language]; const blanks = view.blanks[language];
  const state = view.form.state && language === 'english';
  return (
    <>
      <div className="cn-status">
        {state && w.status === 'approved' ? <Tag color="blue" variant="outlined">State wording</Tag> : state ? <Tag color="gold" variant="outlined">New edition</Tag> : <Tag color={STATUS_TAG[w.status].color} variant="outlined">{STATUS_TAG[w.status].label}</Tag>}
        {w.status === 'approved' && w.approved_by && <span>{w.approved_by}, {formatDate(w.approved_on)}</span>}
        {w.publication && <Typography.Text type="secondary">Source: {w.publication}</Typography.Text>}
        {w.translator_name && <Typography.Text type="secondary">Translator: {[w.translator_name, w.translator_qualification].filter(Boolean).join(', ')}</Typography.Text>}
        {onApprove && w.status !== 'missing' && w.status !== 'approved' && <Button size="small" disabled={blanks.length > 0} onClick={onApprove}>Record approval</Button>}
      </div>
      {state && w.status !== 'approved' && <Alert type="warning" showIcon className="ss-gap-bottom" title="The state published a new edition" description="Nobody can sign it until you record who approved it. Consents already signed keep the edition they were signed on." />}
      {w.status !== 'missing' && blanks.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`This form can’t be used yet. Missing: ${blanks.map((b) => b.label.charAt(0).toLowerCase() + b.label.slice(1)).join(', ')}.`} action={onFill && <Button size="small" onClick={onFill}>Fill in</Button>} />}
    </>
  );
}

function English({ view }: { view: FormView }) {
  const { form } = view; const t = form.wording.english.texts;
  return (
    <div className="cn-paper">
      <Typography.Title level={4}>{t.title}</Typography.Title>
      {t.body && <MergeEditor value={t.body} groups={CONSENT_FIELDS} label="Text" disabled />}
      {t.intro && <p>{t.intro}</p>}{t.effect && <p>{t.effect}</p>}
      {form.questions.map((q) => <div key={q.key} className="cn-paper-question"><p>{q.text}</p><ul>{q.answers.map((a) => <li key={a}>{a}</li>)}</ul></div>)}
      {t.summary && <><Typography.Title level={5}>Summary</Typography.Title><p>{t.summary}</p></>}
      {t.what_it_means && <><Typography.Title level={5}>What signing means</Typography.Title><p>{t.what_it_means}</p></>}
      {t.verbal_script && <><Typography.Title level={5}>Verbal consent script</Typography.Title><p>{t.verbal_script}</p></>}
    </div>
  );
}

interface TranslationValues { source: 'translator' | 'publisher'; translator_name?: string; translator_qualification?: string; publication?: string; texts: Record<string, string> }
function Translation({ view, edit }: { view: FormView; edit: boolean }) {
  const { form: f } = view; const w = f.wording.spanish;
  const { message } = App.useApp();
  const [form] = Form.useForm<TranslationValues>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = useMemo<TranslationValues>(() => ({ source: f.state || w.source === 'publisher' ? 'publisher' : 'translator', translator_name: w.translator_name ?? undefined, translator_qualification: w.translator_qualification ?? undefined, publication: w.source === 'publisher' ? w.publication ?? undefined : undefined, texts: w.texts }), [f.state, w]);
  const source = Form.useWatch('source', form) ?? start.source;
  const save = async (v: TranslationValues) => {
    setBusy(true); setProblem(null);
    try {
      await act('save_consent_translation', { form_key: f.key, language: 'spanish', source: v.source, texts: v.texts, translator_name: v.source === 'translator' ? v.translator_name ?? null : null, translator_qualification: v.source === 'translator' ? v.translator_qualification ?? null : null, publication: v.source === 'publisher' ? v.publication ?? null : null });
      void message.success('Translation saved');
    } catch (e) {
      setProblem(errorText(e));
      if (e instanceof ApiError) form.setFields(e.fields.map((x) => ({ name: x.path.split('.') as never, errors: [x.message] })));
    } finally { setBusy(false); }
  };
  return (
    <Form form={form} layout="vertical" initialValues={start} disabled={!edit} onFinish={(v) => void save(v)}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form.Item name="source" label="Translation from"><Radio.Group options={[{ value: 'translator', label: 'Translator', disabled: f.state }, { value: 'publisher', label: 'Published Spanish edition' }]} /></Form.Item>
      {source === 'translator' ? (
        <div className="cn-two">
          <Form.Item name="translator_name" required label="Translator"><Input maxLength={160} autoComplete="off" /></Form.Item>
          <Form.Item name="translator_qualification" required label="Qualification"><Input maxLength={200} placeholder="ATA certified" /></Form.Item>
        </div>
      ) : <Form.Item name="publication" required label="Publication and edition"><Input maxLength={200} /></Form.Item>}
      <div className="ss-gap-bottom" role="group" aria-label="Translation">
        <div className="cn-pair cn-pair-head"><strong>English</strong><strong>Spanish</strong></div>
        {f.entries.filter((e) => !e.key.startsWith('check_')).map((e) => (
          <div key={e.key} className="cn-pair">
            <div><Typography.Text type="secondary">{e.label}</Typography.Text>{e.key === 'body' ? <MergeEditor value={e.text} groups={CONSENT_FIELDS} label="Text" disabled /> : <div className="l-mt8 l-any l-pre">{e.text}</div>}</div>
            <Form.Item name={['texts', e.key]} required label={e.label}>{e.key === 'body' ? <MergeEditor groups={CONSENT_FIELDS} label={`${e.label} in Spanish`} disabled={!edit} /> : <Input.TextArea lang="es" autoSize={{ minRows: e.long ? 3 : 1, maxRows: 30 }} maxLength={60000} aria-label={`${e.label} in Spanish`} />}</Form.Item>
          </div>
        ))}
      </div>
      {edit && <Button type="primary" htmlType="submit" loading={busy}>Save translation</Button>}
    </Form>
  );
}

export function FormPage() {
  const { key = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const { can, option } = useMeta();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const q = useForm1(key);
  const [editing, setEditing] = useState(false);
  const [approving, setApproving] = useState<FormLanguage | null>(null);
  if (q.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 8 }} /></div>;
  if (q.error || !q.data) return <div className="ss-page"><LoadError page error={q.error} onRetry={() => void q.refetch()} /></div>;
  const view = q.data; const { form } = view;
  const edit = can('setup.customize');
  const wanted = params.get('fill') as FormLanguage | null; const filling = edit && wanted && view.blanks[wanted]?.length ? wanted : null; const tab = params.get('tab') ?? 'english';
  const fill = (language: FormLanguage | null) => setParams({ tab, ...(language ? { fill: language } : {}) }, { replace: true });
  const retire = () => modal.confirm({
    title: `Retire “${form.name}”?`, content: 'Staff can no longer send this form. Signed consents stay on file.', okText: 'Retire form', okButtonProps: { danger: true },
    onOk: async () => { try { await act('retire_consent_form', { form_key: form.key }); void message.success('Form retired'); void navigate('/admin/consent-forms'); } catch (e) { void message.error(errorText(e)); } },
  });
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div className="l-top l-flex l-g8 l-min0">
          <Back to="/admin/consent-forms" label="Consent forms" />
          <div>
            <Typography.Title level={1} className="ss-page-title">{form.name} {!form.active && <Tag>Not in use</Tag>}</Typography.Title>
            <Typography.Text type="secondary">{[form.number && `${form.number} · ${form.edition}`, option('consent_type', form.consent_type)?.label, form.version ? `Version ${form.version}` : null].filter(Boolean).join(' · ')}</Typography.Text>
          </div>
        </div>
        {edit && !form.state && (
          <div className="ss-record-actions">
            <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>Edit</Button>
            <Dropdown trigger={['click']} menu={{ items: [{ key: 'retire', label: 'Retire form', danger: true, onClick: retire }] }}><Button icon={<MoreOutlined />} aria-label="More actions" /></Dropdown>
          </div>
        )}
      </header>
      <Card>
        <Tabs activeKey={tab} onChange={(tab) => setParams({ tab }, { replace: true })} items={[
          { key: 'english', label: 'English', children: <><StatusLine view={view} language="english" onApprove={edit ? () => setApproving('english') : undefined} onFill={edit ? () => fill('english') : undefined} /><English view={view} /></> },
          { key: 'spanish', label: 'Spanish', children: <><StatusLine view={view} language="spanish" onApprove={edit ? () => setApproving('spanish') : undefined} onFill={edit ? () => fill('spanish') : undefined} /><Translation key={JSON.stringify(view.form.wording.spanish.texts)} view={view} edit={edit} /></> },
        ]} />
      </Card>
      <FormEditor key={form.version} open={editing} view={view} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />
      <FillBlanks view={view} language={filling} onClose={() => fill(null)} />
      <ApproveDialog view={view} language={approving} onClose={() => setApproving(null)} />
    </div>
  );
}
