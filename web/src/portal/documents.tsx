// Documents on the member website: what the team shared and what was signed, seen on the page, saved or printed; a file sent in
// without being asked; and the privacy notice (PORT-149, 151, 152, 154, 155). Precedent: MyChart Document Center.
import type { Strings } from './strings';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Radio, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Icon } from '../ui/Icon';
import { papi, portalDownload, portalFile, type Doc, type Me } from './api';
import { longDate, usePortal } from './context';
import { BackLink, Card } from './parts';
import { Loading, Trouble } from './pages';
import { say } from './say';
import { Row, Upload } from './todos';
import { PdfFile } from './pdf';
import { formatPhone } from '../lib/format';

const useDocuments = () => useQuery({ queryKey: ['portal-documents'], queryFn: () => papi<{ available: boolean; documents: Doc[] }>('/api/portal/documents') });

/** A file's name in plain words: no ending, no date (the date stands under it), and the product's own upload names in the reader's language. */
function plainName(name: string, t: Strings): string {
  const bare = name.replace(/\.(pdf|png|jpe?g|heic|webp|docx?)$/i, '').replace(/\s+(\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2} \d{1,2}, \d{4})$/, '').trim();
  if (/^id$/i.test(bare)) return t.photoId;
  if (/^insurance card$/i.test(bare)) return t.cardName;
  if (/^file from member$/i.test(bare)) return t.sentName;
  return bare || name;
}

/** Education and other things to read that the care team assigned, in the reader's language where there is one. */
function Reading() {
  const { t, lang } = usePortal();
  const q = useQuery({ queryKey: ['portal-todos'], queryFn: () => papi<{ reading: Array<{ id: string; title: string; not_translated: boolean }> }>('/api/portal/todos') });
  if (!q.data?.reading?.length) return null;
  return (
    <>
      <h2 className="pt-label">{t.toRead}</h2>
      <ul className="pt-rows">{q.data.reading.map((x) => <Row key={x.id} to={`/my/todo/${x.id}`} icon="file" title={x.title} line={x.not_translated && lang === 'es' ? t.inEnglish : undefined} />)}</ul>
    </>
  );
}

export function DocumentsPage({ self }: { self: boolean }) {
  const { t, lang } = usePortal(); const q = useDocuments();
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  return (
    <>
      <h1 className="pt-hello">{t.documents}</h1>
      {!q.data.available ? <Card><p className="pt-quiet">{t.docsOff}</p></Card> : (
        <>
          <ul className="pt-rows"><Row to="/my/documents/send" icon="upload" title={t.sendUs} /></ul>
          {q.data.documents.length === 0 ? <Card><p className="pt-quiet">{t.docsNone}</p></Card> : (
            <ul className="pt-rows">{q.data.documents.map((d) => <Row key={d.id} to={`/my/documents/${d.id}`} icon="file" title={plainName(d.name, t)} line={longDate(d.date, lang)}
              tag={d.is_new || d.signed || d.only_you ? <>{d.is_new && <Tag color="blue" variant="filled">{t.docNew}</Tag>}{d.signed && <Tag color="green" variant="filled">{t.docSigned}</Tag>}{d.only_you && <Tag variant="filled">{t.onlyYou}</Tag>}</> : undefined} />)}</ul>
          )}
        </>
      )}
      <Reading />
      {self && <Link to="/my/documents/release" className="pt-link">{t.releaseLink}</Link>}
      {self && <Link to="/my/consents" className="pt-link">{t.consentsLink}</Link>}
      <Link to="/my/privacy" className="pt-link">{t.privacyNotice}</Link>
      <Link to="/my/settings/records" className="pt-link">{t.records}</Link>
      <Link to="/my/settings/grievance" className="pt-link">{t.grievancePart}</Link>
    </>
  );
}

export function DocumentPage() {
  const { t, lang } = usePortal(); const { message, modal } = App.useApp(); const { id } = useParams();
  const q = useDocuments(); const client = useQueryClient();
  const doc = q.data?.documents.find((d) => d.id === id);
  const file = useQuery({ queryKey: ['portal-document-file', id], enabled: Boolean(doc), staleTime: Infinity, gcTime: 0, queryFn: () => portalFile(`/api/portal/documents/${id}/download?view=1`) });
  const url = file.data?.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => { if (url) void client.invalidateQueries({ queryKey: ['portal-documents'] }); }, [url, client]);
  if (q.isLoading) return <Loading />;
  if (!doc) return <><BackLink to="/my/documents" label={t.backDocuments} /><Card><p className="pt-quiet">{t.docGone}</p></Card></>;
  // A saved copy leaves the protection of this website, so the member is told first (PORT-152).
  const save = () => modal.confirm({ title: t.saveCopy, content: t.saveCopyWarning, okText: t.download, cancelText: t.cancel, onOk: () => portalDownload(`/api/portal/documents/${id}/download`).catch((e: unknown) => void message.error(say(e, t))) });
  const image = file.data?.type.startsWith('image/'); const pdf = file.data?.type === 'application/pdf';
  // A drawn page does not print well: the file itself opens, where the browser or phone prints it.
  const print = () => { if (pdf && url) window.open(url, '_blank', 'noopener'); else window.print(); };
  return (
    <>
      <BackLink to="/my/documents" label={t.backDocuments} />
      <h1 className="pt-hello">{plainName(doc.name, t)}</h1>
      <p className="pt-meta">{longDate(doc.date, lang)}</p>
      {/* Before the pages: a long document would otherwise hide them. */}
      <Button type="primary" size="large" block onClick={save}>{t.download}</Button>
      {(image || pdf) && <Button size="large" block onClick={print}>{t.print}</Button>}
      {file.isLoading && <Loading />}
      {file.error && <Trouble error={file.error} retry={() => void file.refetch()} />}
      {url && image && <img className="pt-doc-image" src={url} alt={plainName(doc.name, t)} />}
      {url && pdf && <><PdfFile url={url} pageLabel={t.pageOf} problem={t.docNoPreview} /><a className="pt-link" href={url} target="_blank" rel="noreferrer">{t.openFull}</a></>}
      {url && !image && !pdf && <Alert type="info" showIcon title={t.docNoPreview} />}
    </>
  );
}

/** A file nobody asked for: an advance directive, a letter from the county, a new card. */
export function SendFilePage() {
  const { t } = usePortal(); const go = useNavigate(); const client = useQueryClient();
  const [sent, setSent] = useState(false);
  if (sent) return <div className="pt-sent" role="status"><span className="pt-sent-mark"><Icon name="ok" size={24} /></span><h1 className="pt-hello">{t.sentDone}</h1><Button type="primary" size="large" block onClick={() => void go('/my')}>{t.backHome}</Button></div>;
  return (
    <>
      <BackLink to="/my/documents" label={t.backDocuments} />
      <h1 className="pt-hello">{t.sendUs}</h1>
      <Upload todoId={null} onSent={() => { void client.invalidateQueries(); setSent(true); }} />
    </>
  );
}

export function PrivacyPage({ me }: { me: Me }) {
  const { t } = usePortal();
  return (
    <>
      <BackLink to="/my/documents" label={t.backDocuments} />
      <h1 className="pt-hello">{t.privacyNotice}</h1>
      <Card>{me.privacy_notice ? <p className="pt-notice">{me.privacy_notice}</p> : <p className="pt-quiet">{t.privacyAsk}{me.agency?.phone && <> <a href={`tel:${me.agency.phone}`} className="ss-nowrap">{formatPhone(me.agency.phone)}</a></>}</p>}</Card>
    </>
  );
}

interface ReleaseForm { recipient: string; contact: string; what: string; purpose: string; categories: string[]; months: number }
interface Release { id: string; recipient: string; what: string; asked_on: string; stage: 'asked' | 'form_sent' | 'signed' | 'sent' | 'declined'; reason: string | null }

export function ReleasePage() {
  const { t, lang } = usePortal(); const { message } = App.useApp();
  const q = useQuery({ queryKey: ['portal-releases'], queryFn: () => papi<{ releases: Release[] }>('/api/portal/releases') });
  const [form] = Form.useForm<ReleaseForm>(); const [busy, setBusy] = useState(false);
  const stage = { asked: t.releaseAsked, form_sent: t.releaseSign, signed: t.releaseSigned, sent: t.releaseDone, declined: t.releaseNo };
  const send = async ({ months, ...values }: ReleaseForm) => {
    setBusy(true);
    const until = new Date(); until.setMonth(until.getMonth() + months); until.setDate(until.getDate() - 1);
    try { await papi('/api/portal/releases', { json: { ...values, until_on: until.toLocaleDateString('en-CA') } }); form.resetFields(); await q.refetch(); void message.success(t.releaseAsked); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); }
  };
  const field = (name: 'recipient' | 'contact' | 'what' | 'purpose', label: string, max: number) => <Form.Item name={name} label={label} rules={[{ required: true, whitespace: true, message: label }]}><Input size="large" maxLength={max} /></Form.Item>;
  return (
    <>
      <BackLink to="/my/documents" label={t.backDocuments} />
      <h1 className="pt-hello">{t.releaseLink}</h1>
      <p className="pt-quiet">{t.releaseIntro}</p>
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void send(v)}>
        {field('recipient', t.releaseWho, 200)}{field('contact', t.releaseContact, 300)}{field('what', t.releaseWhat, 500)}
        <Form.Item name="categories" label={t.releaseKinds} extra={t.releasePrivate} rules={[{ required: true, message: t.releaseKinds }]}>
          <Checkbox.Group className="pt-choices" options={Object.entries(t.releaseCats).map(([value, label]) => ({ value, label }))} /></Form.Item>
        {field('purpose', t.releaseWhy, 300)}
        <Form.Item name="months" label={t.releaseUntil} rules={[{ required: true, message: t.releaseUntil }]}><Radio.Group className="pt-choices" options={[3, 6, 12].map((n) => ({ value: n, label: t.releaseMonths(n) }))} /></Form.Item>
        <Button type="primary" size="large" block htmlType="submit" loading={busy}>{t.releaseSend}</Button>
      </Form>
      {(q.data?.releases.length ?? 0) > 0 && (
        <Card title={t.releaseMine}>
          <ul className="pt-list">{q.data!.releases.map((r) => (
            <li key={r.id}><span className="pt-list-main"><strong>{r.recipient}</strong><span>{r.what}</span><span className="pt-meta">{longDate(r.asked_on.slice(0, 10), lang)}</span><span>{stage[r.stage]}{r.reason ? ` ${r.reason}` : ''}</span></span></li>
          ))}</ul>
        </Card>
      )}
    </>
  );
}
