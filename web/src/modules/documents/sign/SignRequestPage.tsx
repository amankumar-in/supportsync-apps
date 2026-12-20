// One signature request. While it is a draft this is the builder (who signs, in what order, how they
// prove who they are, and where each mark goes on the pages). Once sent it is the tracker.
import { ArrowLeftOutlined, CheckCircleTwoTone, CloseCircleTwoTone, CopyOutlined, DeleteOutlined, PlusOutlined, SafetyCertificateOutlined, SendOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, DatePicker, Descriptions, Dropdown, Empty, Form, Input, InputNumber, Modal, Radio, Result, Select, Skeleton, Switch, Tag, Timeline, Tooltip, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDateTime, fromNow } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { contentPath, errorText, fetchBytes } from '../api';
import { PdfPages, type PageInfo } from '../PdfPages';
import { KIND_LABEL, SIGNER_STATUS, type FieldType, type LinkResult, type RequestDetail, type Signer, type SignerInput, type SignerKind, type Suggestion } from './types';
import '../../../styles/documents.css';
import '../../../styles/documents-sign.css';

interface DraftSigner extends SignerInput { local: string }
interface DraftField { local: string; signer: string; type: FieldType; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string }

const FIELD_LABEL: Record<FieldType, string> = { signature: 'Signature', initials: 'Initials', date: 'Date signed', text: 'Text', checkbox: 'Tick box' };
const FIELD_SIZE: Record<FieldType, [number, number]> = { signature: [0.34, 0.055], initials: [0.09, 0.04], date: [0.18, 0.032], text: [0.28, 0.032], checkbox: [0.028, 0.022] };
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** The box label, with the signer's name when there is room for it. */
const fit = (label: string, name: string | undefined, width: number, size: number) => {
  const room = Math.floor((width - 6) / (size * 0.58));
  const full = name ? `${label}: ${name}` : label;
  return full.length <= room ? full : label.length <= room ? label : label.slice(0, Math.max(1, room));
};
let serial = 0;
const localId = () => `n${++serial}`;
const READ_REASON = 'Preparing or checking a signature request';

function useDetail(id: string) {
  return useQuery({ queryKey: ['esign-request', id], queryFn: () => api<RequestDetail>(`/api/esign/requests/${id}`), refetchInterval: (query) => (query.state.data && ['sent', 'viewed', 'partly_signed'].includes(query.state.data.request.status) ? 30_000 : false) });
}
function useDocumentBytes(documentId: string | undefined) {
  return useQuery({ queryKey: ['esign-doc-bytes', documentId], enabled: Boolean(documentId), staleTime: Infinity, retry: false, queryFn: async () => (await fetchBytes(contentPath(documentId!, { reason: READ_REASON }))).data });
}

// ---------- The builder (draft) ----------

function Builder({ detail, onChanged }: { detail: RequestDetail; onChanged: () => void }) {
  const { request } = detail;
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const [title, setTitle] = useState(request.title);
  const [order, setOrder] = useState(request.order_mode);
  const [identity, setIdentity] = useState(request.identity_check);
  const [note, setNote] = useState(request.message ?? '');
  const [expires, setExpires] = useState<Dayjs | null>(request.expires_at ? dayjs(request.expires_at) : null);
  const [remind, setRemind] = useState<number | null>(request.remind_every_days ?? 0);
  const [explain, setExplain] = useState(Boolean(request.require_explanation));
  const [verbal, setVerbal] = useState(Boolean(request.verbal_allowed));
  const [signers, setSigners] = useState<DraftSigner[]>(() => detail.signers.map((s) => ({ local: s.id, key: s.id, kind: s.kind, name: s.name, email: s.email, phone: s.phone, member_id: s.member_id, contact_id: s.contact_id, user_id: s.user_id, relationship: s.relationship, position: s.position, language: s.language })));
  const [fields, setFields] = useState<DraftField[]>(() => detail.fields.map((f) => ({ local: f.id, signer: f.signer_id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label ?? '' })));
  const [who, setWho] = useState<string | null>(detail.signers[0]?.id ?? null);
  const [tool, setTool] = useState<FieldType | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | 'send' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [links, setLinks] = useState<LinkResult[] | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const drag = useRef<{ id: string; mode: 'move' | 'resize'; startX: number; startY: number; orig: DraftField; width: number; height: number } | null>(null);
  const pdf = useDocumentBytes(detail.document?.id);
  const suggestions = useQuery({ queryKey: ['esign-suggest', request.member_id], queryFn: () => api<{ signers: Suggestion[]; safetyHold: boolean }>(`/api/esign/suggest${request.member_id ? `?member=${request.member_id}` : ''}`) });

  const touch = () => setDirty(true);
  const colorOf = useMemo(() => new Map(signers.map((s, index) => [s.local, index % 6])), [signers]);
  const activeWho = who && signers.some((s) => s.local === who) ? who : signers[0]?.local ?? null;
  const current = fields.find((f) => f.local === selected) ?? null;

  const patchSigner = (local: string, patch: Partial<DraftSigner>) => { setSigners((list) => list.map((s) => (s.local === local ? { ...s, ...patch } : s))); touch(); };
  const addSigner = (values: Omit<DraftSigner, 'local'>) => {
    const local = localId();
    setSigners((list) => [...list, { ...values, local, position: values.position ?? Math.max(0, ...list.map((s) => s.position ?? 0)) + 1 }]);
    setWho(local);
    touch();
  };
  const removeSigner = (local: string) => { setSigners((list) => list.filter((s) => s.local !== local)); setFields((list) => list.filter((f) => f.signer !== local)); touch(); };
  const patchField = (local: string, patch: Partial<DraftField>) => { setFields((list) => list.map((f) => (f.local === local ? { ...f, ...patch } : f))); touch(); };
  const removeField = (local: string) => { setFields((list) => list.filter((f) => f.local !== local)); setSelected(null); touch(); };

  const place = (event: React.PointerEvent<SVGRectElement>, page: PageInfo) => {
    if (!tool) { setSelected(null); return; }
    if (!activeWho) { setProblem('Add a signer first, then place their boxes.'); return; }
    const box = event.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const [w, h] = FIELD_SIZE[tool];
    const local = localId();
    const x = clamp((event.clientX - box.left) / box.width - w / 2, 0, 1 - w);
    const y = clamp((event.clientY - box.top) / box.height - h / 2, 0, 1 - h);
    setFields((list) => [...list, { local, signer: activeWho, type: tool, page: page.number, x, y, w, h, required: true, label: '' }]);
    setSelected(local);
    setTool(null);
    touch();
  };
  const startDrag = (event: React.PointerEvent<SVGElement>, field: DraftField, mode: 'move' | 'resize') => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.ownerSVGElement!.getBoundingClientRect();
    drag.current = { id: field.local, mode, startX: event.clientX, startY: event.clientY, orig: field, width: box.width, height: box.height };
    setSelected(field.local);
    setWho(field.signer);
  };
  const onDrag = (event: React.PointerEvent<SVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = (event.clientX - d.startX) / d.width;
    const dy = (event.clientY - d.startY) / d.height;
    if (d.mode === 'move') patchField(d.id, { x: clamp(d.orig.x + dx, 0, 1 - d.orig.w), y: clamp(d.orig.y + dy, 0, 1 - d.orig.h) });
    else patchField(d.id, { w: clamp(d.orig.w + dx, 0.015, 1 - d.orig.x), h: clamp(d.orig.h + dy, 0.012, 1 - d.orig.y) });
  };
  const endDrag = () => { drag.current = null; };
  const nudge = (event: React.KeyboardEvent, field: DraftField) => {
    const step = event.shiftKey ? 0.02 : 0.004;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeField(field.local); return; }
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    patchField(field.local, { x: clamp(field.x + move[0], 0, 1 - field.w), y: clamp(field.y + move[1], 0, 1 - field.h) });
  };
  const addAtBottom = () => {
    const last = pages[pages.length - 1];
    if (!last || !activeWho) { setProblem(activeWho ? 'The document is still loading.' : 'Add a signer first.'); return; }
    const index = signers.findIndex((s) => s.local === activeWho);
    const y = clamp(0.86 - index * 0.075, 0.05, 0.9);
    const sig = localId();
    setFields((list) => [...list, { local: sig, signer: activeWho, type: 'signature', page: last.number, x: 0.1, y, w: 0.4, h: 0.055, required: true, label: '' }, { local: localId(), signer: activeWho, type: 'date', page: last.number, x: 0.56, y: y + 0.02, w: 0.2, h: 0.032, required: true, label: '' }]);
    setSelected(sig);
    touch();
  };

  const body = () => ({
    title: title.trim() || request.title, order_mode: order, identity_check: identity, message: note.trim() || null, expires_at: expires ? expires.toISOString() : null, remind_every_days: remind ?? 0,
    ...(request.explanation.has_question ? { require_explanation: explain } : {}), ...(detail.settings.verbal_consent_allowed ? { verbal_allowed: verbal } : {}),
    signers: signers.map((s, index) => ({ ...(s.key ? { key: s.key } : {}), kind: s.kind, name: s.name, email: s.email || null, phone: s.phone || null, member_id: s.member_id ?? null, contact_id: s.contact_id ?? null, user_id: s.user_id ?? null, relationship: s.relationship || null, position: s.position ?? index + 1, language: s.language ?? 'en' })),
    fields: fields.map((f) => ({ signer: signers.findIndex((s) => s.local === f.signer), type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label.trim() || null })),
  });
  const save = async (): Promise<boolean> => {
    setProblem(null);
    try { await api(`/api/esign/requests/${request.id}`, { method: 'PUT', json: body() }); setDirty(false); return true; }
    catch (e) { setProblem(errorText(e)); return false; }
  };
  const saveOnly = async () => { setBusy('save'); if (await save()) { message.success('Saved'); onChanged(); } setBusy(null); };
  const send = async () => {
    setBusy('send');
    if (await save()) {
      try {
        const result = await api<{ links: LinkResult[] }>(`/api/esign/requests/${request.id}/send`, { json: {} });
        const toShow = result.links.filter((l) => l.url);
        message.success('Sent for signature');
        if (toShow.length) setLinks(result.links); else onChanged();
      } catch (e) { setProblem(errorText(e)); onChanged(); }
    }
    setBusy(null);
  };
  const discard = () => modal.confirm({
    title: 'Cancel this draft?', content: 'The draft is closed and stays on file as cancelled.', okText: 'Cancel the draft', okButtonProps: { danger: true }, cancelText: 'Keep it',
    onOk: async () => { try { await api(`/api/esign/requests/${request.id}/void`, { json: { reason: 'Draft cancelled before sending' } }); navigate('/documents/signing'); } catch (e) { message.error(errorText(e)); } },
  });

  const overlay = (page: PageInfo) => (
    <g>
      <rect className={tool ? 'ss-place-bg ss-place-bg-on' : 'ss-place-bg'} x={0} y={0} width={page.width} height={page.height} onPointerDown={(e) => place(e, page)} />
      {fields.filter((f) => f.page === page.number).map((f) => {
        const x = f.x * page.width, y = f.y * page.height, w = f.w * page.width, h = f.h * page.height;
        const signer = signers.find((s) => s.local === f.signer);
        const size = clamp(h * 0.5, 5, 10);
        return (
          <g key={f.local} className={`ss-place-field ss-place-c${colorOf.get(f.signer) ?? 0} ${selected === f.local ? 'ss-place-selected' : ''}`} tabIndex={0} role="button"
            aria-label={`${FIELD_LABEL[f.type]} for ${signer?.name ?? 'a signer'}, page ${f.page}. Arrow keys move it, Delete removes it.`} onKeyDown={(e) => nudge(e, f)} onFocus={() => setSelected(f.local)}>
            <rect className="ss-place-box" x={x} y={y} width={w} height={h} rx={2} onPointerDown={(e) => startDrag(e, f, 'move')} onPointerMove={onDrag} onPointerUp={endDrag} onPointerCancel={endDrag} />
            {f.type !== 'checkbox' && <text className="ss-place-label" x={x + 3} y={y + h / 2 + size * 0.35} fontSize={size}>{fit(`${FIELD_LABEL[f.type]}${f.required ? '' : ' (optional)'}`, signer?.name, w, size)}</text>}
            {selected === f.local && <rect className="ss-place-handle" x={x + w - 5} y={y + h - 5} width={10} height={10} rx={2} onPointerDown={(e) => startDrag(e, f, 'resize')} onPointerMove={onDrag} onPointerUp={endDrag} onPointerCancel={endDrag} />}
          </g>
        );
      })}
    </g>
  );

  const used = new Set(signers.map((s) => `${s.kind}:${s.contact_id ?? s.user_id ?? s.member_id ?? ''}`));
  const addMenu = [
    ...(suggestions.data?.signers ?? []).filter((s) => !used.has(`${s.kind}:${s.contact_id ?? s.user_id ?? s.member_id ?? ''}`)).map((s, index) => ({
      key: `s${index}`, disabled: Boolean(s.blocked), label: <span>{s.name} <Typography.Text type="secondary">({KIND_LABEL[s.kind]}{s.blocked ? `. ${s.blocked}` : ''})</Typography.Text></span>,
      onClick: () => addSigner({ kind: s.kind, name: s.name, email: s.email ?? null, phone: s.phone ?? null, member_id: s.member_id ?? null, contact_id: s.contact_id ?? null, user_id: s.user_id ?? null, relationship: s.relationship ?? null, language: s.language === 'es' ? 'es' : 'en' }),
    })),
    { key: 'outside', label: 'Someone outside the agency (by email or mobile number)', onClick: () => addSigner({ kind: 'outside' as SignerKind, name: '', email: '', phone: '', language: 'en' }) },
  ];

  return (
    <>
      <header className="ss-page-head">
        <div>
          <Link to="/documents/signing"><ArrowLeftOutlined /> Signing</Link>
          <Typography.Title level={3} className="ss-page-title">{request.title} <Tag>Draft</Tag></Typography.Title>
          <Typography.Text type="secondary">{request.number}{detail.document ? ` · ${detail.document.name}` : ''}</Typography.Text>
        </div>
        <div className="ss-record-actions">
          <Button onClick={discard}>Cancel draft</Button>
          <Button onClick={() => void saveOnly()} loading={busy === 'save'} disabled={!dirty}>Save</Button>
          <Button type="primary" icon={<SendOutlined />} loading={busy === 'send'} onClick={() => void send()}>Send for signature</Button>
        </div>
      </header>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" closable={{ onClose: () => setProblem(null) }} />}
      <div className="ss-sig-layout">
        <div className="ss-sig-side">
          <Card title="Who signs" size="small" extra={<Dropdown menu={{ items: addMenu }} trigger={['click']}><Button size="small" icon={<PlusOutlined />}>Add signer</Button></Dropdown>}>
            {suggestions.data?.safetyHold && <Alert type="warning" showIcon title="This member has a safety hold. Only the member may sign." className="ss-gap-bottom" />}
            {!signers.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nobody yet. Add the people who sign." />}
            {signers.map((s) => (
              <div key={s.local} className="ss-sig-signer">
                <Tooltip title="Order. People with the same number sign in any order."><InputNumber min={1} max={20} value={s.position} aria-label={`Order for ${s.name || 'this signer'}`} onChange={(v) => patchSigner(s.local, { position: v ?? 1 })} className="ss-full" /></Tooltip>
                <div className="ss-sig-signer-body">
                  <div className="ss-sig-signer-head"><span className={`ss-sig-dot ss-sig-c${colorOf.get(s.local) ?? 0}`} aria-hidden /><Tag variant="filled">{KIND_LABEL[s.kind]}</Tag>{s.relationship && <Typography.Text type="secondary">{s.relationship}</Typography.Text>}</div>
                  <Input value={s.name} placeholder="Full name" aria-label="Signer name" disabled={s.kind !== 'outside'} onChange={(e) => patchSigner(s.local, { name: e.target.value })} />
                  {s.kind === 'staff' ? <Typography.Text type="secondary">Signs from their own signing inbox after signing in.</Typography.Text> : (
                    <div className="ss-sig-signer-row">
                      <Input value={s.email ?? ''} placeholder="Email" aria-label={`Email for ${s.name || 'this signer'}`} inputMode="email" onChange={(e) => patchSigner(s.local, { email: e.target.value })} />
                      <Input value={s.phone ?? ''} placeholder="Mobile number" aria-label={`Mobile number for ${s.name || 'this signer'}`} inputMode="tel" onChange={(e) => patchSigner(s.local, { phone: e.target.value })} />
                    </div>
                  )}
                  {s.kind !== 'staff' && <Select size="small" value={s.language ?? 'en'} aria-label={`Language for ${s.name || 'this signer'}`} onChange={(v) => patchSigner(s.local, { language: v })} options={[{ value: 'en', label: 'Signing page and messages in English' }, { value: 'es', label: 'Signing page and messages in Spanish' }]} />}
                  {s.kind !== 'staff' && !s.email && !s.phone && <Typography.Text type="secondary">No email or mobile number: they sign in person on your device, or you give them the private link yourself.</Typography.Text>}
                </div>
                <Button type="text" danger icon={<DeleteOutlined />} aria-label={`Remove ${s.name || 'this signer'}`} onClick={() => removeSigner(s.local)} />
              </div>
            ))}
          </Card>
          <Card title="How it is signed" size="small">
            <Form layout="vertical" className="ss-sig-form-grid">
              <Form.Item label="Title" className="ss-full"><Input value={title} maxLength={200} onChange={(e) => { setTitle(e.target.value); touch(); }} /></Form.Item>
              <Form.Item label="Order" className="ss-full">
                <Radio.Group value={order} onChange={(e) => { setOrder(e.target.value as typeof order); touch(); }} options={[{ value: 'sequential', label: 'One after another, by the numbers' }, { value: 'parallel', label: 'Everyone at the same time' }]} />
              </Form.Item>
              <Form.Item label="How signers prove who they are" className="ss-full" extra={identity === 'dob_phone' ? 'Checked against the member’s record. Helpers and outside parties get a one-time code instead.' : identity === 'code' ? 'Sent to their email or mobile number when they open the link.' : 'In-person signers are checked by the staff member who is with them.'}>
                <Select value={identity} onChange={(v) => { setIdentity(v); touch(); }} options={[{ value: 'none', label: 'The private link is enough' }, { value: 'dob_phone', label: 'Date of birth and last 4 digits of their phone' }, { value: 'code', label: 'A one-time code sent to them' }]} />
              </Form.Item>
              <Form.Item label="Message to signers" className="ss-full" extra="Shown on the signing page. Do not put health details here."><Input.TextArea value={note} maxLength={2000} autoSize={{ minRows: 2, maxRows: 5 }} onChange={(e) => { setNote(e.target.value); touch(); }} /></Form.Item>
              <Form.Item label="Expires"><DatePicker className="ss-full" showTime={{ format: 'h:mm A', use12Hours: true, minuteStep: 15 }} format="MMM D, YYYY h:mm A" value={expires} disabledDate={(d) => d.isBefore(dayjs().startOf('day'))} onChange={(v) => { setExpires(v); touch(); }} /></Form.Item>
              <Form.Item label="Remind every (days)" extra="0 means no reminders."><InputNumber className="ss-full" min={0} max={30} value={remind} onChange={(v) => { setRemind(v); touch(); }} /></Form.Item>
              <Form.Item label="Explain before signing" className="ss-full" extra={request.explanation.has_question ? 'Signers read a short explanation and answer one question first. After two wrong answers a staff member must explain it.' : 'Available when the document is made from a template that has an explanation and a question.'}>
                <Switch checked={explain} disabled={!request.explanation.has_question} onChange={(v) => { setExplain(v); touch(); }} aria-label="Explain before signing" />
              </Form.Item>
              <Form.Item label="Verbal consent may be recorded" className="ss-full" extra={detail.settings.verbal_consent_allowed ? 'Staff may record consent given by voice, with a witness. It is recorded as verbal consent, never as a signature.' : 'Switched off for your agency until it is confirmed in writing that your plans accept it (Documents settings).'}>
                <Switch checked={verbal} disabled={!detail.settings.verbal_consent_allowed} onChange={(v) => { setVerbal(v); touch(); }} aria-label="Verbal consent may be recorded" />
              </Form.Item>
            </Form>
          </Card>
        </div>
        <div className="ss-sig-stage">
          <Card title="Where each person signs" size="small">
            <div className="ss-sig-palette">
              <Select value={activeWho} onChange={setWho} placeholder="Choose a signer" aria-label="Place boxes for" options={signers.map((s) => ({ value: s.local, label: <span><span className={`ss-sig-dot ss-sig-c${colorOf.get(s.local) ?? 0}`} aria-hidden /> {s.name || 'Unnamed signer'}</span> }))} />
              <Radio.Group value={tool} optionType="button" buttonStyle="solid" aria-label="Kind of box to place" onChange={(e) => setTool(e.target.value as FieldType)} options={(Object.keys(FIELD_LABEL) as FieldType[]).map((type) => ({ value: type, label: FIELD_LABEL[type] }))} />
              <Button onClick={addAtBottom}>Add signature and date at the bottom of the last page</Button>
            </div>
            {tool
              ? <Alert className="ss-sig-hint" type="info" showIcon title={`Click the page where the ${FIELD_LABEL[tool].toLowerCase()} goes.`} action={<Button size="small" onClick={() => setTool(null)}>Stop</Button>} />
              : !current && <Typography.Paragraph type="secondary" className="ss-sig-hint">Choose a signer and a kind of box, then click the page. Drag a box to move it; drag its corner to resize it. The date is filled in automatically when the person signs.</Typography.Paragraph>}
            {current && (
              <div className="ss-sig-props">
                <strong>{FIELD_LABEL[current.type]}</strong>
                <Select size="small" value={current.signer} aria-label="Who fills this box" onChange={(v) => patchField(current.local, { signer: v })} options={signers.map((s) => ({ value: s.local, label: s.name || 'Unnamed signer' }))} />
                {current.type !== 'signature' && current.type !== 'date' && <Checkbox checked={current.required} onChange={(e) => patchField(current.local, { required: e.target.checked })}>Required</Checkbox>}
                {current.type !== 'signature' && current.type !== 'date' && <Input size="small" value={current.label} maxLength={120} placeholder={current.type === 'checkbox' ? 'What ticking it means' : 'What to write here'} aria-label="Label shown to the signer" onChange={(e) => patchField(current.local, { label: e.target.value })} />}
                <Button size="small" danger icon={<DeleteOutlined />} onClick={() => removeField(current.local)}>Remove</Button>
              </div>
            )}
            {pdf.error
              ? <Alert type="warning" showIcon title={errorText(pdf.error, 'The document could not be opened.')} />
              : <div className="ss-pdf-scroll"><PdfPages data={pdf.data ?? null} overlay={overlay} onLoaded={setPages} /></div>}
          </Card>
        </div>
      </div>
      <Modal open={Boolean(links)} title="Sent. Give these private links to the signers" closable={false} mask={{ closable: false }} footer={<Button type="primary" onClick={() => { setLinks(null); onChanged(); }}>Done</Button>}>
        <LinkList links={links ?? []} />
      </Modal>
    </>
  );
}

function LinkList({ links }: { links: LinkResult[] }) {
  const { message } = App.useApp();
  const copy = async (url: string) => { await navigator.clipboard.writeText(url); message.success('Link copied'); };
  return (
    <div className="ss-sig-links">
      <Typography.Paragraph type="secondary">A link is shown here only when the signer has no email or mobile number on the request. Each link is for that one person and is shown once. Do not open it yourself: nobody signs in another person’s place.</Typography.Paragraph>
      {links.map((link) => (
        <div key={link.signer_id} className="ss-sig-link">
          <strong>{link.name ?? 'Signer'}</strong>
          {link.url ? <><code>{link.url}</code><div><Button size="small" icon={<CopyOutlined />} onClick={() => void copy(link.url!)}>Copy link</Button></div></> : <Typography.Text type="secondary">{link.delivered ? 'The link was sent straight to them.' : 'They will be told when it is their turn.'}</Typography.Text>}
        </div>
      ))}
    </div>
  );
}

// ---------- The tracker (sent) ----------

function Tracker({ detail, onChanged }: { detail: RequestDetail; onChanged: () => void }) {
  const { request, signers } = detail;
  const { can, option, personName, meta } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const manage = can('signature_request.edit') || can('signature_request.create');
  const open = ['sent', 'viewed', 'partly_signed'].includes(request.status);
  const [busy, setBusy] = useState<string | null>(null);
  const [links, setLinks] = useState<LinkResult[] | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [explaining, setExplaining] = useState<Signer | null>(null);
  const [verbalFor, setVerbalFor] = useState<Signer | null>(null);
  const [checks, setChecks] = useState<{ ok: boolean; checks: Array<{ label: string; ok: boolean; detail: string }> } | null>(null);
  const [showDoc, setShowDoc] = useState(false);
  const [verbalForm] = Form.useForm();
  const pdf = useDocumentBytes(showDoc ? detail.document?.id : undefined);
  const status = option('signature_status', request.status);
  const mine = signers.find((s) => s.kind === 'staff' && s.user_id === meta.user.id && s.status !== 'signed');

  const run = async (key: string, action: () => Promise<void>) => { setBusy(key); try { await action(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); } };
  const post = <T,>(path: string, json: unknown = {}) => api<T>(`/api/esign/requests/${request.id}${path}`, { json });
  const overlay = (page: PageInfo) => detail.fields.filter((f) => f.page === page.number).map((f) => {
    const index = signers.findIndex((s) => s.id === f.signer_id);
    return <g key={f.id} className={`ss-place-field ss-place-static ss-place-c${Math.max(0, index) % 6}`}><rect className="ss-place-box" x={f.x * page.width} y={f.y * page.height} width={f.w * page.width} height={f.h * page.height} rx={2} /></g>;
  });

  return (
    <>
      <header className="ss-page-head">
        <div>
          <Link to="/documents/signing"><ArrowLeftOutlined /> Signing</Link>
          <Typography.Title level={3} className="ss-page-title">{request.title} <Tag color={status?.color}>{status?.label ?? request.status}</Tag></Typography.Title>
          <Typography.Text type="secondary">{request.number} · {request.progress}</Typography.Text>
        </div>
        <div className="ss-record-actions">
          {mine?.active && open && <Button type="primary" loading={busy === 'mine'} onClick={() => void run('mine', async () => { navigate((await post<{ url: string }>('/my-link')).url); })}>Read and sign</Button>}
          {request.signed_document_id && <Link to={`/documents?doc=${request.signed_document_id}`}><Button type="primary">Open the signed copy</Button></Link>}
          {open && manage && <Button loading={busy === 'remind'} onClick={() => void run('remind', async () => { const r = await post<{ reminded: number }>('/remind'); message.success(`Reminder sent to ${r.reminded} ${r.reminded === 1 ? 'person' : 'people'}`); onChanged(); })}>Send a reminder</Button>}
          <Button icon={<SafetyCertificateOutlined />} loading={busy === 'verify'} onClick={() => void run('verify', async () => setChecks(await api(`/api/esign/requests/${request.id}/verify`)))}>Check for tampering</Button>
          {!['completed', 'voided'].includes(request.status) && manage && <Button danger onClick={() => { setReason(''); setVoiding(true); }}>Cancel request</Button>}
        </div>
      </header>
      {request.status === 'voided' && <Alert type="warning" showIcon title="This request was cancelled" description={request.void_reason} className="ss-gap-bottom" />}
      {request.status === 'declined' && <Alert type="error" showIcon title="A signer declined" description={signers.find((s) => s.status === 'declined')?.decline_reason} className="ss-gap-bottom" />}
      {request.status === 'expired' && <Alert type="warning" showIcon title="This request expired before everyone signed. Send a new request if it is still needed." className="ss-gap-bottom" />}
      <div className="ss-sig-layout">
        <div className="ss-sig-side">
          <Card title="Signers" size="small">
            {signers.map((s) => (
              <div key={s.id} className="ss-sig-person">
                <div className="ss-sig-person-head">
                  <strong>{s.position}. {s.name}</strong><Tag variant="filled">{KIND_LABEL[s.kind]}</Tag>
                  <Tag color={SIGNER_STATUS[s.status]?.color}>{s.status === 'waiting' && s.active ? 'Their turn' : SIGNER_STATUS[s.status]?.label ?? s.status}</Tag>
                  {s.staff_explain_needed && <Tag color="orange">Needs the document explained</Tag>}
                  {s.locked && <Tag color="red">Link locked</Tag>}
                </div>
                <Typography.Text type="secondary">
                  {[s.relationship, s.email, s.phone].filter(Boolean).join(' · ')}
                  {s.signed_at && <><br />{s.method === 'verbal' ? `Verbal consent recorded by ${s.verbal?.by_name ?? 'staff'}, witness ${s.verbal?.witness ?? ''}` : `${s.method_label ?? 'Signed'}${s.in_person ? ' (in person)' : ''}`} on {formatDateTime(s.signed_at)}{s.ip ? ` from ${s.ip}` : ''}</>}
                  {!s.signed_at && s.viewed_at && <><br />Opened {fromNow(s.viewed_at)}</>}
                  {!s.signed_at && !s.viewed_at && s.last_notified_at && <><br />Told {fromNow(s.last_notified_at)}</>}
                  {s.decline_reason && <><br />Reason: {s.decline_reason}</>}
                </Typography.Text>
                {open && manage && s.active && s.status !== 'signed' && s.kind !== 'staff' && (
                  <div className="ss-sig-person-actions">
                    <Button size="small" type="primary" loading={busy === `in${s.id}`} onClick={() => void run(`in${s.id}`, async () => { navigate((await post<{ url: string }>(`/signers/${s.id}/in-person`)).url); })}>Sign in person on this device</Button>
                    <Button size="small" loading={busy === `ln${s.id}`} onClick={() => void run(`ln${s.id}`, async () => { const link = await post<LinkResult>(`/signers/${s.id}/link`); setLinks([{ ...link, name: s.name }]); onChanged(); })}>{s.email || s.phone ? 'Send a new link' : 'Get a new link'}</Button>
                    {s.staff_explain_needed && <Button size="small" onClick={() => { setReason(''); setExplaining(s); }}>I explained it</Button>}
                    {request.verbal_allowed && detail.settings.verbal_consent_allowed && <Button size="small" onClick={() => { verbalForm.resetFields(); setVerbalFor(s); }}>Record verbal consent</Button>}
                  </div>
                )}
                {open && s.kind === 'staff' && s.status !== 'signed' && s.user_id !== meta.user.id && <Typography.Text type="secondary">{s.active ? 'Signs from their own signing inbox.' : 'Signs after the people before them.'}</Typography.Text>}
              </div>
            ))}
          </Card>
          <Card title="Details" size="small">
            <Descriptions column={1} size="small" items={[
              { key: 'order', label: 'Order', children: request.order_mode === 'parallel' ? 'Everyone at the same time' : 'One after another' },
              { key: 'id', label: 'Identity check', children: option('signer_identity_check', request.identity_check)?.label ?? request.identity_check },
              { key: 'sent', label: 'Sent', children: `${formatDateTime(request.sent_at)}${request.owner_id ? ` by ${personName(request.owner_id)}` : ''}` },
              { key: 'exp', label: 'Expires', children: request.expires_at ? formatDateTime(request.expires_at) : 'No end date' },
              ...(request.completed_at ? [{ key: 'done', label: 'Completed', children: formatDateTime(request.completed_at) }] : []),
              { key: 'src', label: 'Document sent', children: <Tooltip title={request.source_sha256}><span className="ss-sig-hash">{request.source_sha256?.slice(0, 12)}</span></Tooltip> },
              ...(request.signed_sha256 ? [{ key: 'sig', label: 'Signed copy', children: <Tooltip title={request.signed_sha256}><span className="ss-sig-hash">{request.signed_sha256.slice(0, 12)}</span></Tooltip> }] : []),
            ]} />
            {detail.document && !showDoc && <Button className="ss-gap-top" onClick={() => setShowDoc(true)}>Show the document that was sent</Button>}
          </Card>
        </div>
        <div className="ss-sig-side">
          <Card title="What happened" size="small">
            <Timeline items={detail.events.map((e) => ({ color: e.kind === 'declined' || e.kind === 'voided' || e.kind === 'identity_failed' ? 'red' : e.kind === 'signed' || e.kind === 'completed' || e.kind === 'verbal_recorded' ? 'green' : 'blue',
              content: <><strong>{e.label}</strong> · {e.who}{e.detail ? <><br /><Typography.Text type="secondary">{e.detail}</Typography.Text></> : null}<br /><Typography.Text type="secondary">{formatDateTime(e.at)}</Typography.Text> <Tooltip title={`Fingerprint of this event: ${e.hash}`}><span className="ss-sig-hash">{e.hash.slice(0, 12)}</span></Tooltip></> }))} />
          </Card>
          {showDoc && <Card title={detail.document?.name} size="small">{pdf.error ? <Alert type="warning" showIcon title={errorText(pdf.error)} /> : <div className="ss-pdf-scroll"><PdfPages data={pdf.data ?? null} overlay={overlay} /></div>}</Card>}
        </div>
      </div>

      <Modal open={Boolean(links)} title="Private link" onCancel={() => setLinks(null)} footer={<Button type="primary" onClick={() => setLinks(null)}>Done</Button>}><LinkList links={links ?? []} /></Modal>
      <Modal open={voiding} title="Cancel this request" okText="Cancel the request" okButtonProps={{ danger: true, disabled: !reason.trim() }} cancelText="Keep it" confirmLoading={busy === 'void'} onCancel={() => setVoiding(false)}
        onOk={() => void run('void', async () => { await post('/void', { reason }); setVoiding(false); message.success('Request cancelled'); onChanged(); })}>
        <Typography.Paragraph>Signing links stop working. The request and its history stay on file.</Typography.Paragraph>
        <Input.TextArea value={reason} maxLength={500} autoSize={{ minRows: 2 }} placeholder="Why are you cancelling it?" aria-label="Reason" onChange={(e) => setReason(e.target.value)} />
      </Modal>
      <Modal open={Boolean(explaining)} title={`You explained the document to ${explaining?.name ?? ''}`} okText="Record it" okButtonProps={{ disabled: !reason.trim() }} confirmLoading={busy === 'explained'} onCancel={() => setExplaining(null)}
        onOk={() => void run('explained', async () => { await post(`/signers/${explaining!.id}/explained`, { note: reason }); setExplaining(null); message.success('Recorded. They can try the question again.'); onChanged(); })}>
        <Typography.Paragraph>They answered the understanding question wrong twice. Go over the document with them in plain words, then say here how you did it. Recording this under your name lets them try again.</Typography.Paragraph>
        <Input.TextArea value={reason} maxLength={1000} autoSize={{ minRows: 3 }} placeholder="For example: went over each point by phone with an interpreter" aria-label="How you explained it" onChange={(e) => setReason(e.target.value)} />
      </Modal>
      <Modal open={Boolean(verbalFor)} title={`Record verbal consent from ${verbalFor?.name ?? ''}`} okText="Record verbal consent" confirmLoading={busy === 'verbal'} onCancel={() => setVerbalFor(null)} destroyOnHidden
        onOk={() => void verbalForm.validateFields().then((values) => run('verbal', async () => { await post(`/signers/${verbalFor!.id}/verbal`, values); setVerbalFor(null); message.success('Verbal consent recorded'); onChanged(); })).catch(() => undefined)}>
        <Alert type="info" showIcon className="ss-gap-bottom" title="This is recorded as verbal consent under your name, with the witness. It is never shown as a signature. Recording a call needs everyone’s agreement." />
        <Typography.Title level={5}>Read this to them</Typography.Title>
        <div className="ss-sig-script ss-gap-bottom">{request.explanation.verbal_script || 'No script is set for this document. Read the document to them in full.'}</div>
        <Form form={verbalForm} layout="vertical" requiredMark="optional">
          {request.require_explanation && request.explanation.has_question && (
            <Form.Item name="answer" label={`Ask them: ${request.explanation.question}`} rules={[{ required: true, message: 'Choose the answer they gave.' }]}>
              <Radio.Group options={(request.explanation.options ?? []).map((o) => ({ value: o, label: o }))} />
            </Form.Item>
          )}
          <Form.Item name="script_read" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm that you read it to them and they agreed.'))) }]}><Checkbox>I read this to them and they said they agree.</Checkbox></Form.Item>
          <Form.Item name="witness" label="Witness who heard it (not you)" rules={[{ required: true, message: 'Name the witness.' }]}><Input maxLength={160} /></Form.Item>
          <Form.Item name="recording_reference" label="Where the recording is kept, if the call was recorded"><Input maxLength={200} /></Form.Item>
          <Form.Item name="note" label="Note"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
        </Form>
      </Modal>
      <Modal open={Boolean(checks)} title={checks?.ok ? 'Nothing has been changed' : 'Something does not match'} onCancel={() => setChecks(null)} footer={<Button type="primary" onClick={() => setChecks(null)}>Close</Button>}>
        {checks && !checks.ok && <Alert type="error" showIcon className="ss-gap-bottom" title="Stop and tell your administrator before relying on this document." />}
        <div className="ss-sig-checks">
          {checks?.checks.map((c) => <div key={c.label}>{c.ok ? <CheckCircleTwoTone twoToneColor="#52c41a" /> : <CloseCircleTwoTone twoToneColor="#ff4d4f" />} <strong>{c.label}</strong><br /><Typography.Text type="secondary">{c.detail}</Typography.Text></div>)}
        </div>
      </Modal>
    </>
  );
}

export function SignRequestPage() {
  const { id = '' } = useParams();
  const { can } = useMeta();
  const client = useQueryClient();
  const { data, error, isLoading, refetch } = useDetail(id);
  const [version, setVersion] = useState(0);
  const changed = () => { void client.invalidateQueries({ queryKey: ['esign-inbox'] }); void refetch().then(() => setVersion((v) => v + 1)); };
  useEffect(() => { setVersion(0); }, [id]);
  if (isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 8 }} /></div>;
  if (error || !data) return <div className="ss-page"><Result status="warning" title="This request could not be opened" subTitle={errorText(error, 'It may have been removed, or your role may not allow you to see it.')} extra={<Link to="/documents/signing"><Button type="primary">Back to signing</Button></Link>} /></div>;
  const editable = data.request.status === 'draft' && (can('signature_request.edit') || can('signature_request.create'));
  return (
    <div className="ss-page">
      {editable ? <Builder key={`${id}:${version}`} detail={data} onChanged={changed} /> : <Tracker detail={data} onChanged={changed} />}
    </div>
  );
}
