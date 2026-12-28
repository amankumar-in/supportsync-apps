// One signature request. A draft is prepared on the canvas (Prepare.tsx); once sent, this is where it stands, what is in the way,
// and what can still be done about it. Precedent: the DocuSign envelope page.
import { historyItem } from '../../../platform/FieldValue';
import { handOver } from '../../../lib/handed';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Dropdown, Form, Input, Modal, Select, Skeleton, Upload, type MenuProps } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { UserInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Columns, Facts, Fold, Head, MoreActions, Nothing, Notice, Page, Section, Side, Status, type Tone } from '../../../ui/Page';
import { ChoiceAnswers, PaperSignature } from '../../consents/PaperSignature';
import { contentPath, errorText, fetchBytes, printDocument, uploadFile } from '../api';
import { PdfPages, type PageInfo } from '../PdfPages';
import { LinkList } from './links';
import { RequestStatus } from './parts';
import { useSize } from '../../../ui/size';
import { Miss } from './Miss';
import { Prepare } from './Prepare';
import { SignDrawer } from './SignDrawer';
import { identityOptions, KIND_LABEL, ROLE_LABEL, type IdentityCheck, type LinkResult, type RequestDetail, type Signer } from './types';
import '../../../styles/documents.css';
import '../../../styles/documents-sign.css';
import { OrRestricted } from '../../../modules/security/RestrictedRecords';

const stateOf = (s: Signer, open: boolean, paper: boolean): [Tone, string] => (s.status === 'skipped' ? ['none', 'Not needed'] : open && paper ? ['warn', 'Paper only'] : !open && s.status !== 'signed' && s.status !== 'declined' ? ['none', 'Not signed'] : s.status === 'signed' ? ['good', s.role === 'editor' ? 'Passed on' : s.role === 'approver' ? 'Approved' : s.role === 'viewer' ? 'Read' : 'Signed'] : s.status === 'declined' ? ['bad', 'Declined']
  : s.role === 'copy' ? ['none', 'Gets a copy'] : s.wants_paper_at ? ['warn', 'Wants paper'] : s.locked ? ['bad', 'Link locked'] : s.not_sent ? ['warn', 'No message sent']
    : s.status === 'viewed' ? ['info', 'Opened'] : open && s.not_before && s.status === 'waiting' && !s.active ? ['none', `Asked on ${formatDate(s.not_before)}`] : s.active ? ['info', s.role === 'editor' ? 'Editing' : 'Waiting'] : ['none', 'Waiting for earlier signers']);

/** Why each way of sending was refused, one line each. */
const Reasons = ({ text }: { text: string }) => <ul>{text.replace(/^Not sent\. /, '').replace(/ They can sign on the member website.*$/, '').split(/(?=Text: |Email: )/).map((line) => <li key={line}>{line}</li>)}</ul>;

interface CorrectValues { identity?: IdentityCheck; access_code?: string; name: string; email?: string; phone?: string; language: 'en' | 'es'; message?: string }
function CorrectDrawer({ requestId, signer, ways, onClose, onDone }: { ways: RequestDetail['ways']; requestId: string; signer: Signer; onClose: () => void; onDone: (link: LinkResult) => void }) {
  const [form] = Form.useForm<CorrectValues>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const outside = signer.kind === 'outside'; const checks = signer.kind !== 'staff' && signer.role !== 'in_person'; const identity = Form.useWatch('identity', form);
  const save = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true); setProblem(null);
    try { onDone({ ...(await api<LinkResult>(`/api/esign/requests/${requestId}/signers/${signer.id}/correct`, { json: { language: v.language, message: v.message || null, ...(checks ? { identity: v.identity, access_code: v.identity === 'access_code' ? v.access_code || null : null } : {}), ...(outside ? { name: v.name, email: v.email || null, phone: v.phone || null } : {}) } })), name: v.name ?? signer.name }); }
    catch (e) { setProblem(errorText(e)); setBusy(false); }
  };
  return (
    <Drawer open title={`Correct ${signer.name}`} size={640} onClose={onClose} className="ss-form-drawer" footer={<div className="sg-foot l-flex l-g8 l-end"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save and send a new link</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" initialValues={{ name: signer.name, email: signer.email ?? '', phone: signer.phone ?? '', language: signer.language, message: signer.message ?? '', identity: signer.identity_check }}>
        {outside && <>
          <Form.Item label="Name" name="name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={160} /></Form.Item>
          <Form.Item label="Email" name="email" rules={[{ type: 'email', message: 'Enter a valid email address.' }]}><Input maxLength={200} /></Form.Item>
          <Form.Item label="Phone" name="phone"><Input maxLength={40} /></Form.Item>
        </>}
        <Form.Item label="Language" name="language"><Choose options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} /></Form.Item>
        {checks && <Form.Item label="Identity check" name="identity"><Select options={identityOptions(ways, signer.kind)} /></Form.Item>}
        {checks && identity === 'access_code' && <Form.Item label="Access code" name="access_code" extra="Tell them this code yourself. It is not sent with the link and can’t be shown again." rules={[{ required: !signer.has_access_code, message: 'Access code is required.' }]}><Input autoComplete="off" maxLength={24} placeholder={signer.has_access_code ? 'Saved. Type a new one to change it.' : undefined} /></Form.Item>}
        <Form.Item label="Message" name="message" extra="No health information."><Input.TextArea maxLength={2000} autoSize={{ minRows: 2 }} /></Form.Item>
      </Form>
      {!outside && <p className="l-quiet l-small">Name, email, and phone come from their record. Change them there, then send a new link.</p>}
    </Drawer>
  );
}

type Asking = { kind: 'void' } | { kind: 'transfer' } | { kind: 'replace' } | { kind: 'explain' | 'verbal' | 'paper' | 'correct'; signer: Signer } | null;

function Tracker({ detail, onChanged, onCorrectFields }: { detail: RequestDetail; onChanged: () => void; onCorrectFields: () => void }) {
  const { request, signers } = detail;
  const treatment = (request as { child_treatment?: { answer: boolean; from: string; name: string } | null }).child_treatment;
  const { can, option, personName, meta } = useMeta();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const manage = can('signature_request.edit') || can('signature_request.create');
  const open = ['sent', 'viewed', 'partly_signed'].includes(request.status);
  const [busy, setBusy] = useState<string | null>(null);
  const [signing, setSigning] = useState<string | null>(null);
  const [links, setLinks] = useState<LinkResult[] | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [text, setText] = useState('');
  const [way, setWay] = useState<'in_person' | 'phone' | null>(null);
  // Set when a dialog was sent empty: its field is then marked in red until it is filled.
  const [tried, setTried] = useState(false);
  const [unanswerSent, setUnanswerSent] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [save, setSave] = useState<string[]>([]);
  const [checks, setChecks] = useState<{ ok: boolean; checks: Array<{ label: string; ok: boolean; detail: string }> } | null>(null);
  const [verbalForm] = Form.useForm();
  // The document is open on a wide screen, where the page has room for it; on a phone it waits to be asked for.
  const phone = useSize() === 'phone';
  const [asked, setAsked] = useState<boolean | null>(null);
  const showDoc = asked ?? !phone;
  const pdf = useQuery({ queryKey: ['esign-doc-bytes', request.signed_document_id ?? detail.document?.id], enabled: showDoc && Boolean(detail.document), staleTime: Infinity, retry: false, queryFn: async () => (await fetchBytes(contentPath(request.signed_document_id ?? detail.document!.id, { reason: 'Checking a signature request' }))).data });
  const mine = signers.find((s) => s.kind === 'staff' && s.role !== 'editor' && s.user_id === meta.user.id && s.status !== 'signed' && s.active);

  const run = async (key: string, action: () => Promise<void>) => { setBusy(key); try { await action(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); } };
  // The device changes hands: the screen leaves this page and locks for staff, so it is said first.
  const askHandOver = (s: { id: string; name: string }) => modal.confirm({ title: `Hand this device to ${s.name}?`, content: 'The screen opens the document for them to read and sign, and is locked for staff. Your password or signing PIN brings you back.', okText: 'Hand over', onOk: () => run('here', async () => { handOver((await post<{ url: string }>(`/signers/${s.id}/in-person`)).url); }) });
  const post = <T,>(path: string, json: unknown = {}) => api<T>(`/api/esign/requests/${request.id}${path}`, { json });
  const ask = (next: Asking) => { setText(''); setWay(null); setTried(false); setTo(null); verbalForm.resetFields(); setAsking(next); };
  const red = (empty: boolean, words: string) => (tried && empty ? { validateStatus: 'error' as const, help: words } : {});
  const done = (words: string) => { setAsking(null); message.success(words); onChanged(); };
  const overlay = (page: PageInfo) => detail.fields.filter((f) => f.page === page.number).map((f) => {
    const index = signers.findIndex((s) => s.id === f.signer_id);
    return <g key={f.id} className={`ss-place-field ss-place-static ss-place-c${Math.max(0, index) % 6}`}><rect className="ss-place-box" x={f.x * page.width} y={f.y * page.height} width={f.w * page.width} height={f.h * page.height} rx={2} /></g>;
  });
  const actions = (s: Signer): NonNullable<MenuProps['items']> => (!open || !manage || s.status === 'signed' || s.status === 'skipped' || s.role === 'copy' ? [] : s.role === 'editor' ? [] : [
    ...(s.not_before && s.status === 'waiting' && !s.active ? [{ key: 'now', label: 'Ask now', onClick: () => void run('now', async () => { await post(`/signers/${s.id}/ask-now`); done(`${s.name} was asked`); }) }] : []),
    ...(s.active && s.kind !== 'staff' && detail.paper_only.includes(s.id) ? [{ key: 'paper', label: 'Record paper signature', onClick: () => ask({ kind: 'paper', signer: s }) }] : []),
    ...(s.active && s.kind !== 'staff' && !detail.paper_only.includes(s.id) ? [
      { key: 'here', label: 'Sign in person', onClick: () => askHandOver(s) },
      ...(s.role !== 'in_person' ? [{ key: 'link', label: s.email || s.phone ? 'Send a new link' : 'Get a new link', onClick: () => void run('link', async () => { setLinks([{ ...(await post<LinkResult>(`/signers/${s.id}/link`)), name: s.name }]); onChanged(); }) }] : []),
      ...(s.kind === 'member' || s.kind === 'helper' ? [{ key: 'explain', label: 'Record explanation', onClick: () => ask({ kind: 'explain', signer: s }) }] : []),
      ...(request.verbal_allowed ? [{ key: 'verbal', label: 'Record verbal consent', onClick: () => ask({ kind: 'verbal', signer: s }) }] : []),
      { key: 'paper', label: 'Record paper signature', onClick: () => ask({ kind: 'paper', signer: s }) },
    ] : []),
    ...(detail.paper_only.includes(s.id) ? [] : [{ key: 'correct', label: 'Correct recipient', onClick: () => ask({ kind: 'correct' as const, signer: s }) }]),
  ]);

  const declined = signers.find((s) => s.status === 'declined');
  const unanswered = detail.questions.filter((q) => !q.answer);
  const waiting = signers.filter((s) => s.active && s.status !== 'signed' && s.role !== 'copy');
  const menu: NonNullable<MenuProps['items']> = [
    ...(detail.document ? [{ key: 'doc', label: 'Open source document', onClick: () => void navigate(`/documents?doc=${request.document_id}`) }, ...(open ? [...(can('feature.print') ? [{ key: 'print', label: 'Print', onClick: () => void run('print', () => printDocument(detail.document!.id)) }] : [])] : [])] : []),
    { key: 'verify', label: 'Check for changes', onClick: () => void run('verify', async () => setChecks(await api(`/api/esign/requests/${request.id}/verify`))) },
    ...(open && manage ? [{ key: 'fields', label: 'Correct fields', onClick: onCorrectFields }, ...(!request.template_id && !signers.some((s) => s.status === 'signed') ? [{ key: 'replace', label: 'Replace the file', onClick: () => ask({ kind: 'replace' }) }] : []), { key: 'transfer', label: 'Transfer to another sender', onClick: () => ask({ kind: 'transfer' }) }] : []),
    historyItem('signature_request', request.id),
    ...(!['completed', 'voided'].includes(request.status) && manage ? [{ type: 'divider' as const }, { key: 'void', label: 'Void request', danger: true, onClick: () => ask({ kind: 'void' }) }] : []),
  ];
  const signer = asking && 'signer' in asking ? asking.signer : null;
  // Said only when a check was really made: not for paper, a call, or a device handed over.
  const checked = [...new Set(signers.filter((s) => s.role !== 'copy' && s.role !== 'in_person' && s.kind !== 'staff' && !s.in_person && !s.visit && s.method !== 'paper' && s.method !== 'verbal').map((s) => s.identity_check))].filter((v) => v !== 'none');
  const last = detail.events[detail.events.length - 1];
  // Asked for, but no message left: the page never calls that "Sent".
  const noMessage = !signers.some((s) => s.last_notified_at) && signers.some((s) => s.not_sent);
  const nothingWent = open && noMessage;
  const first = waiting.find((s) => s.not_sent && s.kind !== 'staff' && !detail.paper_only.includes(s.id));

  return (
    <Page cards parts className="sg-page">
      <Head title={request.title} tab="Signature request" back={{ to: '/documents/signing', label: 'Signature requests' }} status={nothingWent ? <Status tone="warn">Waiting, no message sent</Status> : <RequestStatus value={request.status} />}
        about={<>{[request.number, request.progress].filter(Boolean).join(' · ')}{request.member_id ? <> · <Link to={`/o/member/${request.member_id}`}>{request._labels?.member_id ?? 'Member'}</Link></> : null}</>}
        actions={<>
          <MoreActions items={menu} />
          {detail.my_edit ? <><Button onClick={onCorrectFields}>Edit fields</Button><Button type="primary" loading={busy === 'pass'} onClick={() => void run('pass', async () => { await post('/pass-on'); done('Sent to the signers'); })}>Finish and send on</Button></>
            : mine && open ? <Button type="primary" loading={busy === 'mine'} onClick={() => void run('mine', async () => { setSigning((await post<{ url: string }>('/my-link')).url); })}>Review and sign</Button>
            : request.signed_document_id ? <Button type="primary" onClick={() => void navigate(`/documents?doc=${request.signed_document_id}`)}>Open signed copy</Button>
              : nothingWent && manage && first ? <>
                {first.kind === 'member' && request.member_id && /agreed to text/i.test(first.not_sent ?? '') && <Button data-saves onClick={() => void navigate(`/o/member/${request.member_id}?tab=messages`)}>Get text agreement</Button>}
                <Button type="primary" loading={busy === 'here'} onClick={() => askHandOver(first)}>Sign in person</Button>
              </>
              : open && manage && !nothingWent && !waiting.some((s) => detail.paper_only.includes(s.id)) ? <Button data-saves loading={busy === 'remind'} onClick={() => void run('remind', async () => { const r = await post<{ reminded: number }>('/remind'); done(`Reminder sent to ${r.reminded} ${r.reminded === 1 ? 'person' : 'people'}`); })}>Send reminder</Button> : null}
        </>} />
      <Notice of={[
        request.status === 'voided' && { tone: 'warn', title: 'Request voided', why: request.void_reason },
        declined && { tone: 'bad', title: `${declined.name} declined to sign`, why: declined.decline_reason },
        request.status === 'expired' && { tone: 'warn', title: 'Request expired', why: 'Send a new request if it is still needed.' },
        ...(open ? waiting.filter((s) => detail.paper_only.includes(s.id)).map((s) => ({ tone: 'warn' as const, title: `${s.name} requires paper documents`, why: 'They withdrew consent to electronic documents. Print this and record the signed copy.', action: manage ? <Button data-saves onClick={() => ask({ kind: 'paper', signer: s })}>Record paper signature</Button> : undefined })) : []),
        ...(detail.stopped ?? []).map((x) => ({ tone: 'warn' as const, title: `${signers.find((s) => s.id === x.signer_id)?.name ?? 'A recipient'} can’t open their link`, why: x.why })),
        ...(open ? waiting.filter((s) => s.not_sent && !detail.paper_only.includes(s.id) && !(detail.stopped ?? []).some((x) => x.signer_id === s.id)).map((s) => ({ tone: 'warn' as const, title: s.kind === 'member' ? `${s.name} can sign on the member website` : `${s.name} can sign in person or on paper`, why: s.kind === 'member' ? 'No message was sent to them. They can also sign in person or on paper.' : 'No message was sent to them.', details: <Reasons text={s.not_sent!} /> })) : []),
        ...(open ? waiting.filter((s) => s.wants_paper_at && !detail.paper_only.includes(s.id)).map((s) => ({ tone: 'warn' as const, title: `${s.name} asked to sign on paper`, action: manage ? <Button data-saves onClick={() => ask({ kind: 'paper', signer: s })}>Record paper signature</Button> : undefined })) : []),
      ]} />
      <Columns side={(
        <Side title="Details">
          <Facts items={[
            ['Sent', request.sent_at && !noMessage ? formatDateTime(request.sent_at) : request.sent_at ? 'No message sent' : 'Not sent'],
            ['Sender', request.owner_id ? personName(request.owner_id) : 'SupportSync'],
            open && ['Expires', request.expires_at ? formatDateTime(request.expires_at) : 'No expiry'],
            request.completed_at && ['Completed', formatDateTime(request.completed_at)],
            ['Signing order', request.order_mode === 'parallel' ? 'All at once' : 'In order'],
            checked.length > 0 && ['Identity check', checked.map((v) => option('signer_identity_check', v)?.label ?? 'Password').join(', ')],
            treatment && ['Substance use treatment', `${treatment.answer ? 'Yes' : 'No'}, ${treatment.from === 'records' ? 'from the records' : `answered by ${treatment.name}`}`],
            detail.basis.length > 0 && ['Consent basis', <>{detail.basis.map((x) => <div key={x.signer_id}>{detail.basis.length > 1 ? `${x.name}: ` : ''}{x.words}{x.signed ? '' : ' (not signed yet)'}</div>)}</>],
          ]} />
        </Side>
      )}>
        <Section title="Recipients">
          <ul className="sg-people is-tracker">
            {signers.map((s, index) => {
              const [tone, words] = stateOf(s, open, detail.paper_only.includes(s.id)); const items = actions(s);
              return (
                <li key={s.id}>
                  <span className={`ss-sig-dot ss-sig-c${index % 6}`} aria-hidden />
                  <span className="sg-name">
                    <b>{s.name}</b>
                    <small>{[ROLE_LABEL[s.role], KIND_LABEL[s.kind], s.relationship, s.email, formatPhone(s.phone)].filter(Boolean).join(' · ')}</small>
                    {s.typed_other && <small><Status tone="warn">Another name typed</Status> {s.typed_other}</small>}
                    {s.signed_at && <small>{s.method === 'verbal' ? `Verbal consent recorded by ${s.verbal?.by_name ?? 'staff'}, witness ${s.verbal?.witness ?? ''}` : `${s.method_label ?? 'Signed'}${s.visit ? ', during a video visit' : s.in_person ? ', in person' : ''}`} · {formatDateTime(s.signed_at)}{s.meaning ? ` · as ${s.meaning}` : ''}{s.proof ? ` · ${s.proof}` : ''}</small>}
                    {!s.signed_at && s.viewed_at && <small>Opened {formatDateTime(s.viewed_at)}</small>}
                    {!s.signed_at && !s.viewed_at && s.last_notified_at && <small>Sent {formatDateTime(s.last_notified_at)}</small>}
                    {(s.attached ?? []).map((a) => <small key={a.key}><Link to={`/documents?doc=${a.document_id}`}>{a.name}</Link></small>)}
                  </span>
                  <Status tone={tone}>{words}</Status>
                  {items.length > 0 ? <Dropdown trigger={['click']} menu={{ items }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${s.name}`} /></Dropdown> : <span />}
                </li>
              );
            })}
          </ul>
        </Section>
        {detail.document && (
          <Section title="Document" extra={<Button size="small" aria-expanded={showDoc} onClick={() => setAsked(!showDoc)}>{showDoc ? 'Hide pages' : 'Show pages'}</Button>}>
            {showDoc && (pdf.error ? <p role="alert">{errorText(pdf.error)}</p> : <div className="ss-pdf-scroll" tabIndex={0} role="region" aria-label="Pages"><PdfPages data={pdf.data ?? null} overlay={request.status === 'completed' ? undefined : overlay} /></div>)}
          </Section>
        )}
        {detail.questions.length > 0 && (
          <Section title="Questions" count={unanswered.length || undefined}>
            <ul className="sg-results">
              {detail.questions.map((q) => (
                <li key={q.id}>
                  <span><b>{q.question}</b><small>{signers.find((s) => s.id === q.signer_id)?.name} · {formatDateTime(q.asked_at)}</small>{q.answer && <small>{q.answered_name}: {q.answer}</small>}
                    {!q.answer && manage && <span className="l-grid l-g8 l-left l-mt8"><Input.TextArea aria-label="Answer" placeholder="Answer" status={unanswerSent === q.id && !answers[q.id]?.trim() ? 'error' : undefined} maxLength={2000} autoSize={{ minRows: 1, maxRows: 4 }} value={answers[q.id] ?? ''} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} />
                      <Miss on={unanswerSent === q.id && !answers[q.id]?.trim()} text="Answer is required." />
                      <Button data-saves loading={busy === q.id} onClick={() => (!answers[q.id]?.trim() ? setUnanswerSent(q.id) : void run(q.id, async () => { await post(`/questions/${q.id}/answer`, { answer: answers[q.id] }); done('Answer sent'); }))}>Send answer</Button></span>}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {detail.offers.length > 0 && can('member.edit') && (
          <Section title="Answers that differ from the record">
            <Checkbox.Group className="l-grid l-g8" value={save} onChange={(v) => setSave(v as string[])} options={detail.offers.map((o) => ({ value: o.field_id, label: `${o.label}: ${o.value}${o.current ? ` (record has ${o.current})` : ''}` }))} />
            <Button data-saves className="ss-gap-top" disabled={!save.length} loading={busy === 'offers'} onClick={() => void run('offers', async () => { await post('/offers', { field_ids: save }); setSave([]); done('Saved to the record'); })}>Save to record</Button>
          </Section>
        )}
        <Fold title="History" summary={last ? `${last.label} · ${formatDateTime(last.at)}` : 'Nothing yet'}>
          <ol className="sg-history">
            {detail.events.map((e) => <li key={e.hash}><b>{e.label}</b> · {e.who}{e.detail ? <small>{e.detail}</small> : null}<small>{formatDateTime(e.at)} · <span className="ss-sig-hash">{e.hash.slice(0, 12)}</span></small></li>)}
          </ol>
          <Facts items={[['Original SHA-256', <span key="s" className="ss-sig-hash">{request.source_sha256 ?? ''}</span>], request.signed_sha256 && ['Signed SHA-256', <span key="g" className="ss-sig-hash">{request.signed_sha256}</span>]]} />
        </Fold>
      </Columns>

      <Modal open={Boolean(links)} title="Signing link" onCancel={() => setLinks(null)} footer={<Button type="primary" onClick={() => setLinks(null)}>Done</Button>}><LinkList links={links ?? []} /></Modal>
      <Modal open={asking?.kind === 'void'} title="Void request" okText="Void request" okButtonProps={{ danger: true }} cancelText="Keep request" confirmLoading={busy === 'void'} onCancel={() => setAsking(null)} destroyOnHidden
        onOk={() => (!text.trim() ? setTried(true) : void run('void', async () => { await post('/void', { reason: text }); done('Request voided'); }))}>
        <p>Signing links stop working.</p>
        <Form layout="vertical" component={false}><Form.Item label="Reason" required {...red(!text.trim(), 'Reason is required.')}><Input.TextArea value={text} maxLength={500} autoSize={{ minRows: 2 }} aria-label="Reason" onChange={(e) => setText(e.target.value)} /></Form.Item></Form>
      </Modal>
      <Modal open={asking?.kind === 'replace'} title="Replace the file" footer={<Button onClick={() => setAsking(null)}>Cancel</Button>} onCancel={() => setAsking(null)} destroyOnHidden>
        <p>The people and their links stay. Everyone reads the new file before signing.</p>
        <Upload accept=".pdf,.png,.jpg,.jpeg" showUploadList={false} beforeUpload={(file) => { void run('replace', async () => {
          const up = await uploadFile('/api/documents/upload', file, { on_duplicate: 'keep_both', ...(request.member_id ? { object: 'member', record_id: String(request.member_id) } : {}) }, () => undefined).done;
          const added = up.results?.[0];
          if (!added?.document) throw new Error(added?.message ?? 'The file was not uploaded.');
          const out = await post<{ moved: number }>('/document', { document_id: added.document.id });
          done(out.moved ? 'File replaced. Some boxes moved to the last page; check them under Correct fields.' : 'File replaced');
        }); return false; }}><Button type="primary" loading={busy === 'replace'}>Choose the new file</Button></Upload>
      </Modal>
      <Modal open={asking?.kind === 'transfer'} title="Transfer to another sender" okText="Hand over" confirmLoading={busy === 'transfer'} onCancel={() => setAsking(null)} destroyOnHidden
        onOk={() => (!to ? setTried(true) : void run('transfer', async () => { await post('/transfer', { user_id: to }); done('Handed over'); }))}>
        <Form layout="vertical" component={false}><Form.Item label="Staff member" required {...red(!to, 'Staff member is required.')}><UserInput value={to ?? undefined} onChange={(v) => setTo((v as string) ?? null)} /></Form.Item></Form>
      </Modal>
      <Modal open={asking?.kind === 'explain'} title="Record explanation" okText="Record explanation" confirmLoading={busy === 'explained'} onCancel={() => setAsking(null)} destroyOnHidden
        onOk={() => (!way || !text.trim() ? setTried(true) : void run('explained', async () => { await post(`/signers/${signer!.id}/explained`, { note: text, way }); done('Explanation recorded'); }))}>
        <Form layout="vertical" component={false}><Form.Item label="How" required {...red(!way, 'Method is required.')}><Choose label="How" value={way} onChange={setWay} options={[{ value: 'in_person', label: 'In person' }, { value: 'phone', label: 'By phone' }]} /></Form.Item><Form.Item label="Explanation" required {...red(!text.trim(), 'Explanation is required.')}><Input.TextArea value={text} maxLength={1000} autoSize={{ minRows: 3 }} aria-label="Explanation" onChange={(e) => setText(e.target.value)} /></Form.Item></Form>
      </Modal>
      <Modal open={asking?.kind === 'verbal'} title="Record verbal consent" width={640} okText="Record verbal consent" okButtonProps={{ disabled: detail.verbal?.ok === false }} confirmLoading={busy === 'verbal'} onCancel={() => setAsking(null)} destroyOnHidden
        onOk={() => void verbalForm.validateFields().then((values) => run('verbal', async () => { const { marks, witness_id, ...rest } = values as Record<string, unknown> & { marks?: Record<string, string>; witness_id?: string }; await post(`/signers/${signer!.id}/verbal`, { ...rest, witness: witness_id ? personName(witness_id) : null, ticked: Object.values(marks ?? {}) }); done('Verbal consent recorded'); })).catch(() => undefined)}>
        {detail.verbal && !detail.verbal.ok && <Notice of={[{ tone: 'warn', title: detail.verbal.why ?? 'A recorded verbal consent can’t be used here.' }]} />}
        <p>It is recorded as verbal consent, never as a signature. Everyone on the call must agree to being recorded.</p>
        <div className="ss-sig-script ss-gap-bottom">{request.explanation.verbal_script || 'No script. Read the full document aloud.'}</div>
        <Form form={verbalForm} layout="vertical" requiredMark="optional">
          {signer && <ChoiceAnswers fields={detail.fields} signerId={signer.id} />}
          <Form.Item name="script_read" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm the signer heard the script and agreed.'))) }]}><Checkbox>Script read; signer agreed</Checkbox></Form.Item>
          <Form.Item name="witness_id" label="Staff witness" dependencies={['recording_reference']} rules={[({ getFieldValue }) => ({ validator: (_, v) => (v || String(getFieldValue('recording_reference') ?? '').trim() ? Promise.resolve() : Promise.reject(new Error('Name a staff witness or give the recording reference.'))) })]}><UserInput /></Form.Item>
          <Form.Item name="recording_reference" label="Recording reference"><Input maxLength={200} /></Form.Item>
          <Form.Item noStyle dependencies={['recording_reference']}>{({ getFieldValue }) => (String(getFieldValue('recording_reference') ?? '').trim() ? <Form.Item name="recording_agreed" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm that everyone on the call agreed to the recording.'))) }]}><Checkbox>Everyone on the call agreed to the recording</Checkbox></Form.Item> : null)}</Form.Item>
          <Form.Item name="note" label="Note"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
        </Form>
      </Modal>
      {asking?.kind === 'paper' && <PaperSignature requestId={request.id} signerId={signer!.id} onClose={() => setAsking(null)} onSaved={onChanged} />}
      {asking?.kind === 'correct' && <CorrectDrawer ways={detail.ways} requestId={request.id} signer={signer!} onClose={() => setAsking(null)} onDone={(link) => { setAsking(null); if (link.url || link.refused) setLinks([link]); else message.success('Recipient corrected'); onChanged(); }} />}
      <SignDrawer url={signing} title={request.title} onClose={() => { setSigning(null); onChanged(); }} />
      <Modal open={Boolean(checks)} title="Check for changes" onCancel={() => setChecks(null)} destroyOnHidden footer={<Button onClick={() => setChecks(null)}>Close</Button>}>
        {checks && <Notice of={[checks.ok
          ? { tone: 'info', title: `Nothing has changed since it was ${request.status === 'completed' ? 'signed' : 'sent'}` }
          : { tone: 'bad', title: 'Something has changed. Do not rely on this document, and tell your administrator.' }]} />}
        {checks && <Fold title="Technical details" summary={checks.ok ? 'Audit trail and file integrity verified' : 'View integrity errors'}>
          <ul className="sg-results">{checks.checks.map((c) => <li key={c.label}><span><b><Icon name={c.ok ? 'ok' : 'failed'} label={c.ok ? 'Passed' : 'Failed'} /> {c.label}</b><small>{c.detail}</small></span></li>)}</ul>
        </Fold>}
      </Modal>
    </Page>
  );
}

export function SignRequestPage() {
  const { id = '' } = useParams();
  const { can } = useMeta();
  const client = useQueryClient();
  const { data, error, isLoading, refetch } = useQuery({ queryKey: ['esign-request', id], queryFn: () => api<RequestDetail>(`/api/esign/requests/${id}`), refetchInterval: (query) => (query.state.data && ['sent', 'viewed', 'partly_signed'].includes(query.state.data.request.status) ? 30_000 : false) });
  const [version, setVersion] = useState(0);
  const [correcting, setCorrecting] = useState(false);
  const changed = () => { void client.invalidateQueries({ queryKey: ['esign-inbox'] }); void refetch().then(() => setVersion((v) => v + 1)); };
  useEffect(() => { setVersion(0); setCorrecting(false); }, [id]);
  if (isLoading) return <Page><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  if (error || !data) return <OrRestricted object="signature_request" id={id} status={error}><Page><Nothing title="Signature request could not be opened" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error, 'It was removed, or your role can’t view it.')}</Nothing></Page></OrRestricted>;
  const editable = data.request.status === 'draft' && (can('signature_request.edit') || can('signature_request.create'));
  if (editable) return <Prepare key={`${id}:${version}`} detail={data} onChanged={changed} />;
  if (correcting) return <Prepare key={`${id}:fix`} detail={data} correcting onChanged={changed} onClose={() => setCorrecting(false)} />;
  return <Tracker detail={data} onChanged={changed} onCorrectFields={() => setCorrecting(true)} />;
}
