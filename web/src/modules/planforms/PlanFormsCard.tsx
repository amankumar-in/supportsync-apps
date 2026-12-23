// The plan's own forms for a referral, a member or a case: which apply, which exist and where each stands. Shown on
// the referral page, the member's case overview and the page workflow steps open.
import { UploadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Empty, Modal, Skeleton, Tag, Tooltip, Typography, Upload } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate } from '../../lib/format';
import { ApiError } from '../../lib/api';
import { errorText, uploadFile } from '../documents/api';
import '../../styles/planforms.css';
import { handStatus, startByHand } from './hand';
import { Status } from '../../ui/Page';
import { getOptions, KIND, startForm, STATUS, type FormOption, type Subject } from './api';

export function PlanFormsCard({ subject, kinds, title = 'Plan forms' }: { subject: Subject; kinds?: string[]; title?: string }) {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const q = useQuery({ queryKey: ['plan-form-options', subject.memberId ?? null, subject.referralId ?? null, subject.episodeId ?? null], queryFn: () => getOptions(subject) });
  const [busy, setBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [needBlank, setNeedBlank] = useState<FormOption | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (q.isLoading) return <section className="pf-card"><Skeleton active paragraph={{ rows: 3 }} title={false} /></section>;
  if (q.error || !q.data) return <section className="pf-card"><Alert type="error" showIcon title="Plan forms could not be loaded" description={errorText(q.error)} /></section>;
  const d = q.data;
  const all = d.forms.filter((f) => !kinds || kinds.includes(f.kind));
  const fits = all.filter((f) => !f.refusal || f.versions.length > 0);
  const others = all.filter((f) => f.refusal && f.versions.length === 0);
  const start = async (form: FormOption) => {
    setBusy(form.id);
    try { navigate(`/plan-forms/${(await startForm(subject, form.id)).id}`); }
    catch (e) {
      // The publisher does not serve this blank to software: a person adds it once.
      if (e instanceof ApiError && e.code === 'blank_needed') { setProblem(null); setNeedBlank(form); }
      else void message.error(errorText(e));
    }
    finally { setBusy(null); }
  };
  const row = (form: FormOption) => {
    const current = form.versions.find((x) => !['superseded', 'cancelled'].includes(x.status)) ?? null;
    const status = current ? STATUS[current.status] : null;
    return (
      <li key={form.id} className="pf-option">
        <div className="pf-option-main">
          <span className="pf-option-title">{current ? <Link to={`/plan-forms/${current.id}`}>{form.title}</Link> : form.title}</span>
          <Typography.Text type="secondary" className="pf-option-meta">{form.statewide ? `${form.plan} · ` : ''}{KIND[form.kind] ?? form.kind} · {form.language}{form.number ? ` · ${form.number}` : ''}{form.hasSignature ? ' · Signature required' : ''}</Typography.Text>
          {form.refusal && <Typography.Text type="secondary" className="pf-option-meta">{form.refusal}</Typography.Text>}
          {form.edition === 'changed' && <Typography.Text type="danger" className="pf-option-meta">A newer edition is available. This form is on hold until its field map is updated.</Typography.Text>}
          {current && <Typography.Text type="secondary" className="pf-option-meta">Version {current.version}{current.sentAt ? ` · Submitted ${formatDate(current.sentAt)}` : current.finalizedAt ? ` · Final ${formatDate(current.finalizedAt)}` : ''}{current.status === 'sent' && current.acknowledgeBy ? ` · Acknowledgment due ${formatDate(current.acknowledgeBy)}` : ''}</Typography.Text>}
        </div>
        <div className="pf-option-act">
          {status && <Tag color={status.color} variant="filled">{status.label}</Tag>}
          {current ? <Button size="small" onClick={() => navigate(`/plan-forms/${current.id}`)}>Open</Button>
            : <Tooltip title={form.refusal ?? (d.canEdit ? '' : 'Your role can’t start plan forms.')}><Button size="small" type="primary" disabled={Boolean(form.refusal) || !d.canEdit || form.edition === 'changed'} loading={busy === form.id} onClick={() => void start(form)}>Start</Button></Tooltip>}
        </div>
      </li>
    );
  };
  // The plan's own forms worked by hand: what was made for this case, and the blanks one can be started on. The newest version speaks for a form.
  const made = (d.hand?.forms ?? []).filter((f) => (!kinds || kinds.includes(f.kind)) && f.status !== 'superseded'); const blanks = (d.hand?.blanks ?? []).filter((b) => !kinds || kinds.includes(b.kind));
  const begin = async (blank: string) => { setBusy(blank); try { navigate(`/plan-forms/${(await startByHand(blank, subject)).id}`); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const byHand = (made.length > 0 || blanks.length > 0) && (
    <>
      <div className="pf-hand"><Typography.Text strong>By hand</Typography.Text>{d.canEdit && blanks.length > 0 && <Dropdown trigger={['click']} menu={{ items: blanks.map((b) => ({ key: b.id, label: `${b.title} (${b.kind_label}, ${b.edition})`, onClick: () => void begin(b.id) })) }}><Button size="small" loading={blanks.some((b) => b.id === busy)}>Start form by hand</Button></Dropdown>}</div>
      {made.length > 0 && <ul className="pf-options">{made.map((f) => { const s = handStatus(f); return <li key={f.id} className="pf-option"><div className="pf-option-main"><span className="pf-option-title"><Link to={`/plan-forms/${f.id}`}>{f.title}</Link></span><Typography.Text type="secondary" className="pf-option-meta">{KIND[f.kind] ?? f.kind} · Version {f.version}{f.sentAt ? ` · Sent ${formatDate(f.sentAt)}` : ''}{f.status === 'sent' && f.acknowledgeBy ? ` · Receipt due ${formatDate(f.acknowledgeBy)}` : f.status === 'acknowledged' && !f.answer && f.answerBy ? ` · Answer due ${formatDate(f.answerBy)}` : ''}</Typography.Text></div><div className="pf-option-act"><Status tone={s.tone}>{s.label}</Status></div></li>; })}</ul>}
    </>
  );
  return (
    <section className="pf-card" aria-label={title}>
      <Typography.Title level={5}>{title}{d.plan && all.some((f) => !f.statewide) ? `: ${d.plan}` : ''}</Typography.Title>
      {all.length === 0 && !byHand ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={d.payer ? `No ${d.payer.name} forms` : 'No payer on this case'} /> : (
        <>
          {!d.identity.ok && <Alert className="pf-alert" type="warning" showIcon title="Identity not verified" description={d.identity.why} action={d.identity.fix && <Link to={d.identity.fix.path}>{d.identity.fix.label}</Link>} />}
          {all.length === 0 ? null : fits.length === 0 ? <Typography.Text type="secondary">No applicable forms</Typography.Text> : <ul className="pf-options">{fits.map(row)}</ul>}
          {others.length > 0 && <Button type="link" size="small" className="pf-more" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Hide' : 'Show'} {others.length === 1 ? '1 inapplicable form' : `${others.length} inapplicable forms`}</Button>}
          {showAll && <ul className="pf-options is-muted">{others.map(row)}</ul>}
          {byHand}
        </>
      )}
      <Modal open={Boolean(needBlank)} title="Upload blank form" footer={null} onCancel={() => setNeedBlank(null)} destroyOnHidden>
        {needBlank && (
          <div className="pf-blank">
            <Typography.Paragraph>{needBlank.plan} doesn't allow software to fetch “{needBlank.title}”. Download the blank form from the publisher and upload it here.</Typography.Paragraph>
            <Typography.Paragraph><a href={needBlank.url} target="_blank" rel="noreferrer">Open publisher’s form</a> ({needBlank.number})</Typography.Paragraph>
            {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
            <Upload accept=".pdf" maxCount={1} showUploadList={false} customRequest={({ file, onSuccess, onError }) => {
              uploadFile('/api/plan-forms/blanks', file as File, { set: needBlank.set, form: needBlank.id }, () => undefined).done
                .then(async (r) => { onSuccess?.(r); const form = needBlank; setNeedBlank(null); void message.success('Blank form uploaded.'); await q.refetch(); await start(form); })
                .catch((e: unknown) => { setProblem(errorText(e)); onError?.(e as Error); });
            }}><Button type="primary" icon={<UploadOutlined />}>Upload blank PDF</Button></Upload>
          </div>
        )}
      </Modal>
    </section>
  );
}
