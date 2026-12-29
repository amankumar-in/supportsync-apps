// Preparing a request: who receives it and in what order, and the boxes on the pages. The same canvas corrects the boxes of people
// who have not signed after it is sent. Precedent: the DocuSign prepare page.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Dropdown, Form, Input, InputNumber, Modal, Select, Tooltip, type MenuProps } from 'antd';
import { agencyDay } from '../../../lib/format';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { act } from '../../../lib/act';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { Columns, Fold, Head, MoreActions, Nothing, Notice, Page, Side, Status } from '../../../ui/Page';
import { AiButton } from '../../ai/AiButton';
import { useAiButtons } from '../../ai/WriteWithAi';
import { contentPath, errorText, fetchBytes } from '../api';
import { PdfPages, type PageInfo } from '../PdfPages';
import { FIELD_LABEL, FieldPanel, type Box } from './FieldPanel';
import { SuggestedFields, type Proposal } from './SuggestedFields';
import { LinkList } from './links';
import { RecipientDrawer, type Recipient } from './RecipientDrawer';
import { fills, identityOptions, ROLE_LABEL, KIND_LABEL, signs, type FieldProps, type FieldType, type LinkResult, type RequestDetail, type SignerKind, type Suggestion } from './types';

const SIZE: Partial<Record<FieldType, [number, number]>> = { signature: [0.34, 0.055], initials: [0.09, 0.04], date: [0.18, 0.032], checkbox: [0.028, 0.022], note: [0.4, 0.04], drawing: [0.4, 0.14], payment: [0.24, 0.036] };
const sizeOf = (t: FieldType) => SIZE[t] ?? [0.28, 0.032];
const FIRST: FieldType[] = ['signature', 'initials', 'date', 'name', 'text', 'checkbox'];
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
let serial = 0;
const localId = () => `n${++serial}`;

export function Prepare({ detail, correcting, onChanged, onClose }: { detail: RequestDetail; /** Correct the boxes of a sent request. */ correcting?: boolean; onChanged: () => void; onClose?: () => void }) {
  const { request } = detail;
  const { can, option } = useMeta();
  const phone = useSize() === 'phone';
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const ai = useAiButtons();
  const [settings, setSettings] = useState(() => ({ title: request.title, order_mode: request.order_mode, identity_check: request.identity_check, message: request.message ?? '', expires_at: request.expires_at ? String(request.expires_at) : null, first_reminder_days: request.first_reminder_days ?? 0, remind_every_days: request.remind_every_days ?? 0, expiry_warning_days: request.expiry_warning_days ?? 0, verbal_allowed: Boolean(request.verbal_allowed), may_pass_on: Boolean(request.may_pass_on) }));
  const [recipients, setRecipients] = useState<Recipient[]>(() => detail.signers.map((s) => ({ local: s.id, key: s.id, kind: s.kind, role: s.role, name: s.name, email: s.email, phone: s.phone, member_id: s.member_id, contact_id: s.contact_id, user_id: s.user_id, relationship: s.relationship, position: s.position, language: s.language, message: s.message, sees: s.sees, wants: s.wants, identity: s.identity ?? null, has_access_code: s.has_access_code, only_when: s.only_when ?? null, wait_days: s.wait_days ?? null })));
  const locked = new Set(correcting ? detail.signers.filter((s) => s.status === 'signed' || s.status === 'skipped').map((s) => s.id) : []);
  const [boxes, setBoxes] = useState<Box[]>(() => detail.fields.map((f) => ({ local: f.id, choice: f.choice, signer: f.signer_id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label ?? '', name: f.name ?? '', props: f.props ?? {} })));
  const eligible = recipients.filter((r) => fills(r.role) && !locked.has(r.local));
  const [who, setWho] = useState<string | null>(eligible[0]?.local ?? null);
  const [tool, setTool] = useState<FieldType | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState<Recipient | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [anchorTried, setAnchorTried] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | 'send' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [links, setLinks] = useState<LinkResult[] | null>(null);
  // A member who takes paper: the request can still go out, to be printed and recorded.
  const [paper, setPaper] = useState(false);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const saved_ = useRef(new Map<string, string>());
  const drag = useRef<{ id: string; mode: 'move' | 'resize'; startX: number; startY: number; orig: Box; width: number; height: number } | null>(null);
  const pdf = useQuery({ queryKey: ['esign-doc-bytes', detail.document?.id], enabled: Boolean(detail.document), staleTime: Infinity, retry: false, queryFn: async () => (await fetchBytes(contentPath(detail.document!.id, { reason: 'Preparing a signature request' }))).data });
  const suggestions = useQuery({ queryKey: ['esign-suggest', request.member_id, request.related_id], enabled: !correcting, queryFn: () => api<{ signers: Suggestion[]; safetyHold: boolean; why: string | null; short: string | null }>(`/api/esign/suggest${request.member_id ? `?member=${request.member_id}` : request.related_object === 'opportunity' ? `?opportunity=${request.related_id}` : ''}`) });

  // A refusal speaks of the boxes as they were: once they change, it no longer stands.
  const touch = () => { setDirty(true); setProblem(null); };
  // A helper who may not sign: the way to their record, where the authority is kept.
  const refused = recipients.find((r) => r.kind === 'helper' && r.contact_id && problem?.startsWith(`${r.name} cannot sign`))?.contact_id;
  const colorOf = useMemo(() => new Map(recipients.map((s, i) => [s.local, i % 6])), [recipients]);
  const active = who && eligible.some((s) => s.local === who) ? who : eligible[0]?.local ?? null;
  const current = picked.length === 1 ? boxes.find((b) => b.local === picked[0]) ?? null : null;
  const many = boxes.filter((b) => picked.includes(b.local));
  const patch = (local: string, p: Partial<Box>) => { setBoxes((list) => list.map((b) => (b.local === local ? { ...b, ...p } : b))); touch(); };
  const remove = (ids: string[]) => { setBoxes((list) => list.filter((b) => !ids.includes(b.local))); setPicked([]); touch(); };
  /** Boxes with an answer get a name, so that other boxes and recipients can depend on it. */
  const nameFor = (type: FieldType, taken: string[]) => { if (['signature', 'initials', 'date', 'note', 'drawing', 'attachment'].includes(type)) return ''; let n = 1; while (taken.includes(`${type}_${n}`)) n++; return `${type}_${n}`; };
  const fresh = (type: FieldType, page: number, x: number, y: number, more: Partial<Box> = {}): Box => {
    const [w, h] = sizeOf(type);
    const props: FieldProps = type === 'radio' || type === 'dropdown' ? { options: ['Yes', 'No'] } : {};
    return { local: localId(), signer: active!, type, page, x: clamp(x, 0, 1 - (more.w ?? w)), y: clamp(y, 0, 1 - (more.h ?? h)), w, h, required: type !== 'checkbox', label: '', name: '', props, ...more };
  };
  const put = (list: Box[]) => { setBoxes((all) => { const taken = all.map((b) => b.name); return [...all, ...list.map((b) => { const name = b.name || nameFor(b.type, taken); taken.push(name); return { ...b, name }; })]; }); setPicked(list.length === 1 ? [list[0]!.local] : []); setTool(null); touch(); };
  const noOne = () => { setProblem('Add someone who signs first.'); };
  const atPoint = (e: { clientX: number; clientY: number; currentTarget: SVGElement }, type: FieldType, page: PageInfo) => {
    if (!active) { noOne(); return; }
    const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect(); const [w, h] = sizeOf(type);
    put([fresh(type, page.number, (e.clientX - box.left) / box.width - w / 2, (e.clientY - box.top) / box.height - h / 2)]);
  };
  const startDrag = (e: React.PointerEvent<SVGElement>, b: Box, mode: 'move' | 'resize') => {
    e.stopPropagation();
    if (locked.has(b.signer)) return;
    if (e.shiftKey) { setPicked((p) => (p.includes(b.local) ? p.filter((x) => x !== b.local) : [...p, b.local])); return; }
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    drag.current = { id: b.local, mode, startX: e.clientX, startY: e.clientY, orig: b, width: rect.width, height: rect.height };
    if (!picked.includes(b.local) || picked.length === 1) setPicked([b.local]);
    setWho(b.signer);
  };
  const onDrag = (e: React.PointerEvent<SVGElement>) => {
    const d = drag.current; if (!d) return;
    const dx = (e.clientX - d.startX) / d.width; const dy = (e.clientY - d.startY) / d.height;
    if (d.mode === 'move') patch(d.id, { x: clamp(d.orig.x + dx, 0, 1 - d.orig.w), y: clamp(d.orig.y + dy, 0, 1 - d.orig.h) });
    else patch(d.id, { w: clamp(d.orig.w + dx, 0.015, 1 - d.orig.x), h: clamp(d.orig.h + dy, 0.012, 1 - d.orig.y) });
  };
  const endDrag = () => { drag.current = null; };
  const keys = (e: React.KeyboardEvent, b: Box) => {
    const step = e.shiftKey ? 0.02 : 0.004;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove([b.local]); return; }
    const move = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
    if (!move) return;
    e.preventDefault();
    patch(b.local, { x: clamp(b.x + move[0], 0, 1 - b.w), y: clamp(b.y + move[1], 0, 1 - b.h) });
  };
  const align = (how: 'left' | 'top' | 'size') => {
    const lead = many[0]!;
    setBoxes((list) => list.map((b) => (!picked.includes(b.local) ? b : how === 'left' ? { ...b, x: clamp(lead.x, 0, 1 - b.w) } : how === 'top' ? { ...b, y: clamp(lead.y, 0, 1 - b.h) } : { ...b, w: clamp(lead.w, 0.015, 1 - b.x), h: clamp(lead.h, 0.012, 1 - b.y) })));
    touch();
  };
  const signatureAtEnd = () => {
    const last = pages[pages.length - 1];
    if (!eligible.length) { noOne(); return; }
    if (!last) return;
    // Everybody who signs and has no signature box yet gets one, so that one press is enough.
    const lacking = eligible.filter((s) => !boxes.some((b) => b.signer === s.local && b.type === 'signature'));
    const who = lacking.length ? lacking.map((s) => s.local) : [active ?? eligible[0]!.local];
    put(who.flatMap((signer) => {
      const y = clamp(0.86 - eligible.findIndex((s) => s.local === signer) * 0.075, 0.05, 0.9);
      return [{ ...fresh('signature', last.number, 0.1, y), signer }, { ...fresh('date', last.number, 0.56, y + 0.02), signer }];
    }));
    // The boxes land at the foot of the last page: go there, so the person sees them.
    window.setTimeout(() => { const all = document.querySelectorAll('.ss-pdf-scroll .ss-place-box'); all[all.length - 1]?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 150);
  };


  const signing = recipients.filter((r) => signs(r.role));
  const wire = (b: Box) => ({ choice: b.choice, type: b.type, page: b.page, x: b.x, y: b.y, w: b.w, h: b.h, required: b.required, label: b.label.trim() || null, name: b.name.trim() || null, props: Object.keys(b.props).length ? b.props : null });
  const body = () => ({
    title: settings.title.trim() || request.title, order_mode: settings.order_mode, identity_check: settings.identity_check, message: settings.message.trim() || null, expires_at: settings.expires_at,
    first_reminder_days: settings.first_reminder_days, remind_every_days: settings.remind_every_days, expiry_warning_days: settings.expiry_warning_days, may_pass_on: settings.may_pass_on,
    ...(request.verbal_allowed ? { verbal_allowed: settings.verbal_allowed } : {}),
    signers: recipients.map((s, i) => ({ ...(s.key ? { key: s.key } : {}), kind: s.kind, role: s.role, name: s.name, email: s.email || null, phone: s.phone || null, member_id: s.member_id ?? null, contact_id: s.contact_id ?? null, user_id: s.user_id ?? null, relationship: s.relationship || null, position: s.position ?? i + 1, language: s.language ?? 'en', message: s.message || null, sees: s.sees ?? null, wants: s.wants ?? null, identity: s.identity ?? null, ...(s.access_code ? { access_code: s.access_code } : {}), only_when: s.only_when ?? null, wait_days: s.wait_days ?? null })),
    fields: boxes.filter((b) => recipients.some((r) => r.local === b.signer && fills(r.role))).map((b) => ({ ...wire(b), signer: recipients.findIndex((s) => s.local === b.signer) })),
  });
  const save = async (): Promise<boolean> => {
    setProblem(null);
    try {
      if (correcting) await api(`/api/esign/requests/${request.id}/fields`, { method: 'PUT', json: { fields: boxes.filter((b) => !locked.has(b.signer)).map((b) => ({ ...wire(b), signer: b.signer })) } });
      else {
        const saved = await api<RequestDetail>(`/api/esign/requests/${request.id}`, { method: 'PUT', json: body() });
        // New recipients learn the number they were saved under.
        const left = saved.signers.filter((s) => !recipients.some((r) => r.key === s.id));
        saved_.current = new Map(recipients.map((r) => { const key = r.key ?? left.splice(left.findIndex((s) => s.kind === r.kind && s.name === r.name && s.position === (r.position ?? s.position)), 1)[0]?.id ?? ''; return [key, r.local]; }));
        const ids = new Map([...saved_.current].map(([id, local]) => [local, id]));
        setRecipients((l) => l.map((r) => ({ ...r, key: ids.get(r.local) || r.key, has_access_code: r.has_access_code || Boolean(r.access_code), access_code: null })));
      }
      setDirty(false); return true;
    } catch (e) { setProblem(errorText(e)); return false; }
  };
  const saveOnly = async () => { setBusy('save'); if (await save()) { message.success(correcting ? 'Fields corrected' : 'Draft saved'); onChanged(); if (correcting) onClose?.(); } setBusy(null); };
  const send = async () => {
    setBusy('send');
    if (await save()) {
      try {
        const result = await api<{ links: LinkResult[] }>(`/api/esign/requests/${request.id}/send`, { json: {} });
        if (result.links.length && result.links.every((l) => l.refused)) message.warning('Ready to sign. No message was sent.'); else message.success('Sent for signature');
        if (result.links.some((l) => l.url || l.refused)) setLinks(result.links); else onChanged();
      } catch (e) { if (e instanceof ApiError && e.code === 'paper_only') setPaper(true); setProblem(errorText(e)); }
    }
    setBusy(null);
  };
  const sendOnPaper = async () => {
    setBusy('send');
    try { await api(`/api/esign/requests/${request.id}/send`, { json: { paper: true } }); message.success('Ready for paper'); onChanged(); }
    catch (e) { setProblem(errorText(e)); }
    setBusy(null);
  };
  const discard = () => modal.confirm({
    title: 'Cancel draft?', content: 'The draft is kept on file as canceled.', okText: 'Cancel draft', okButtonProps: { danger: true }, cancelText: 'Keep draft',
    onOk: async () => { try { await api(`/api/esign/requests/${request.id}/void`, { json: { reason: 'Draft canceled before sending' } }); void navigate('/documents/signing'); } catch (e) { message.error(errorText(e)); } },
  });
  const help = async (words: string | null) => {
    if (!active) { noOne(); return; }
    try {
      const found = (await api<{ boxes: Array<{ type?: FieldType; page: number; x: number; y: number; w: number; h: number; options?: string[] }> }>(`/api/esign/requests/${request.id}/help${words ? `?anchor=${encodeURIComponent(words)}` : ''}`)).boxes;
      if (!found.length) { message.info('Nothing was found in the document'); return; }
      put(found.map((f) => fresh(f.type ?? tool ?? 'signature', f.page, f.x, f.y, { ...(f.w ? { w: f.w, h: f.h } : {}), ...(f.options ? { props: { options: f.options } } : {}) })));
      message.success(`${found.length} ${found.length === 1 ? 'field' : 'fields'} added`);
    } catch (e) { setProblem(errorText(e)); }
  };
  const suggest = async () => {
    if (!signing.length) { noOne(); return; }
    setSuggesting(true); setTool(null); setPicked([]);
    if (await save()) {
      try {
        const out = await act<{ proposals: Proposal[] }>('suggest_sign_fields', { request_id: request.id });
        // A place that already has a box of the same person and kind is not offered again.
        const list = out.proposals.flatMap((p) => { const signer = saved_.current.get(p.signer); return !signer || boxes.some((b) => b.signer === signer && b.type === p.type && b.page === p.page && Math.abs(b.x - p.x) < 0.06 && Math.abs(b.y - p.y) < 0.04) ? [] : [{ ...p, signer }]; });
        setProposals(list); if (!list.length) message.info('No more fields to suggest');
      } catch (e) { setProblem(errorText(e)); }
    }
    setSuggesting(false);
  };
  const keep = (list: Proposal[]) => { put(list.map((p) => ({ ...fresh(p.type, p.page, p.x, p.y, { w: p.w, h: p.h }), signer: p.signer, label: p.label ?? '', required: p.required }))); setProposals((l) => l.filter((p) => !list.includes(p))); };
  const toTemplate = async () => {
    const roles = signing.map((r, i) => ({ key: `signer${i + 1}`, label: KIND_LABEL[r.kind], role: r.role, order: r.position ?? i + 1 }));
    const placed = boxes.flatMap((b) => { const i = signing.findIndex((r) => r.local === b.signer); return i < 0 || b.choice ? [] : [{ ...wire(b), signer: i }]; });
    try { await api(`/api/o/document_template/${request.template_id}`, { method: 'PATCH', json: { placed_fields: placed, signer_roles: roles } }); message.success('Field layout saved to the template'); } catch (e) { setProblem(errorText(e)); }
  };

  const menu: NonNullable<MenuProps['items']> = [
    ...(recipients.length ? [{ key: 'preview', label: 'Preview as', children: recipients.filter((r) => r.role !== 'copy').map((r) => ({ key: r.local, label: r.name, onClick: () => { setPreview(r.local); setPicked([]); } })) }] : []),
    { key: 'anchor', label: 'Place by words in the text', onClick: () => { setAnchorTried(false); setAnchor(''); } },
    { key: 'boxes', label: 'Use the PDF’s own boxes', onClick: () => void help(null) },
    ...(request.template_id && can('document_template.edit') ? [{ key: 'template', label: 'Save field layout to template', onClick: () => void toTemplate() }] : []),
    { type: 'divider' as const },
    { key: 'cancel', label: 'Cancel draft', danger: true, onClick: discard },
  ];
  const nextOrder = (list: Recipient[]) => Math.max(0, ...list.map((x) => x.position ?? 0)) + 1;
  const used = new Set(recipients.map((s) => `${s.kind}:${s.contact_id ?? s.user_id ?? s.member_id ?? ''}`));
  const addItems: MenuProps['items'] = [
    ...(suggestions.data?.signers ?? []).filter((s) => !used.has(`${s.kind}:${s.contact_id ?? s.user_id ?? s.member_id ?? ''}`)).map((s, i) => ({
      key: `s${i}`, disabled: Boolean(s.blocked), label: <span className="sg-name"><b>{s.name}</b><small>{s.blocked ?? KIND_LABEL[s.kind]}</small></span>,
      onClick: () => { const local = localId(); setRecipients((l) => [...l, { local, kind: s.kind, role: 'signer', name: s.name, email: s.email ?? null, phone: s.phone ?? null, member_id: s.member_id ?? null, contact_id: s.contact_id ?? null, user_id: s.user_id ?? null, relationship: s.relationship ?? null, language: s.language === 'es' ? 'es' : 'en', position: nextOrder(l) }]); setWho(local); touch(); },
    })),
    { key: 'outside', label: 'Someone else', onClick: () => setEditing({ local: localId(), kind: 'outside' as SignerKind, role: 'signer', name: '', email: '', phone: '', language: 'en', position: nextOrder(recipients) }) },
  ];
  const steps = [...new Set(recipients.filter((r) => r.role !== 'copy').map((r) => r.position ?? 1))].sort((a, b) => a - b);
  const shownTo = preview ? recipients.find((r) => r.local === preview) : null;
  const sees = (page: number) => !shownTo?.sees?.length || !request.parts || shownTo.sees.some((i) => page >= request.parts![i]!.from && page <= request.parts![i]!.to);

  const overlay = (page: PageInfo) => (
    <g>
      <rect className={tool ? 'ss-place-bg ss-place-bg-on' : 'ss-place-bg'} x={0} y={0} width={page.width} height={page.height}
        onPointerDown={(e) => { if (tool) atPoint(e, tool, page); else setPicked([]); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const type = e.dataTransfer.getData('text/field') as FieldType; if (type) atPoint(e, type, page); }} />
      {boxes.filter((b) => b.page === page.number && (!preview || b.signer === preview)).map((b) => {
        const x = b.x * page.width, y = b.y * page.height, w = b.w * page.width, h = b.h * page.height;
        const signer = recipients.find((s) => s.local === b.signer);
        const size = clamp(h * 0.5, 5, 10);
        const words = `${b.label || FIELD_LABEL[b.type]}${b.required ? '' : ' (optional)'}${preview ? '' : `: ${signer?.name ?? ''}`}`;
        const still = Boolean(preview) || locked.has(b.signer);
        // Never half a name: when the whole line does not fit, the box says only what it is for. Its color says whose it is.
        const room = Math.max(4, Math.floor((w - 6) / (size * 0.56))); const shortened = (words.length <= room ? words : b.label || FIELD_LABEL[b.type]).slice(0, room);
        return (
          <g key={b.local} className={`ss-place-field ss-place-c${colorOf.get(b.signer) ?? 0} ${picked.includes(b.local) ? 'ss-place-selected' : ''} ${still ? 'ss-place-static' : ''}`} {...(still ? { 'aria-label': words } : { tabIndex: 0, role: 'button', 'aria-label': `${FIELD_LABEL[b.type]} for ${signer?.name ?? 'recipient'}, page ${b.page}`, onKeyDown: (e: React.KeyboardEvent) => keys(e, b), onFocus: () => setPicked((p) => (p.includes(b.local) ? p : [b.local])) })}>
            <rect className="ss-place-box" x={x} y={y} width={w} height={h} rx={2} onPointerDown={still ? undefined : (e) => startDrag(e, b, 'move')} onPointerMove={onDrag} onPointerUp={endDrag} onPointerCancel={endDrag} />
            {b.type !== 'checkbox' && <text className="ss-place-label" x={x + 3} y={y + h / 2 + size * 0.35} fontSize={size}>{shortened}</text>}
            {!still && picked.length === 1 && picked[0] === b.local && <rect className="ss-place-handle" x={x + w - 5} y={y + h - 5} width={10} height={10} rx={2} onPointerDown={(e) => startDrag(e, b, 'resize')} onPointerMove={onDrag} onPointerUp={endDrag} onPointerCancel={endDrag} />}
          </g>
        );
      })}
      {!preview && proposals.filter((p) => p.page === page.number).map((p) => <g key={p.id} className={`ss-place-field ss-place-static ss-place-offer ss-place-c${colorOf.get(p.signer) ?? 0}`}><rect className="ss-place-box" x={p.x * page.width} y={p.y * page.height} width={p.w * page.width} height={p.h * page.height} rx={2} /><title>{`Suggested: ${FIELD_LABEL[p.type]}`}</title></g>)}
      {!sees(page.number) && <><rect className="sg-unseen" x={0} y={0} width={page.width} height={page.height} /><text className="sg-unseen-words" x={page.width / 2} y={page.height / 2} textAnchor="middle" fontSize={16}>Not shown to {shownTo!.name}</text></>}
    </g>
  );

  // The chosen box's settings stand beside the page, so that choosing a box never moves the page under the pointer.
  const fieldSide = preview ? null : many.length > 1 ? (
    <Side title={`${many.length} fields`} extra={<Button size="small" onClick={() => setPicked([])}>Done</Button>}>
      <div className="sg-props l-flex l-col l-g12" role="group" aria-label="Chosen fields"><Button size="small" onClick={() => align('left')}>Align left</Button><Button size="small" onClick={() => align('top')}>Align top</Button><Button size="small" onClick={() => align('size')}>Same size</Button><Button size="small" danger onClick={() => remove(picked)}>Remove</Button></div>
    </Side>
  ) : current && !locked.has(current.signer) ? (
    <Side title={`${FIELD_LABEL[current.type]} field`} extra={<Button size="small" onClick={() => setPicked([])}>Done</Button>}>
      <FieldPanel refused={Boolean(problem)} box={current} boxes={boxes} pages={pages.length} recipients={eligible.map((s) => ({ value: s.local, label: s.name || 'Unnamed' }))} onPatch={(p) => patch(current.local, p)} onRemove={() => remove([current.local])}
        onCopy={() => put([{ ...current, local: localId(), name: '', choice: null, y: clamp(current.y + current.h + 0.01, 0, 1 - current.h) }])}
        onEveryPage={() => put(pages.filter((p) => p.number !== current.page && !boxes.some((x) => x.signer === current.signer && x.type === current.type && x.page === p.number)).map((p) => ({ ...current, local: localId(), page: p.number, name: '' })))} />
    </Side>
  ) : null;

  const set = <K extends keyof typeof settings>(key: K, value: (typeof settings)[K]) => { setSettings((s) => ({ ...s, [key]: value })); touch(); };
  const identityWords = option('signer_identity_check', settings.identity_check)?.label ?? settings.identity_check;
  const paletteMore: MenuProps['items'] = (Object.keys(FIELD_LABEL) as FieldType[]).filter((t) => phone || !FIRST.includes(t)).map((t) => ({ key: t, label: FIELD_LABEL[t], onClick: () => setTool(t) }));
  const days = (label: string, key: 'first_reminder_days' | 'remind_every_days' | 'expiry_warning_days', max: number) => <Form.Item label={label}><InputNumber className="ss-full" min={0} max={max} value={settings[key]} onChange={(v) => set(key, v ?? 0)} /></Form.Item>;

  return (
    <Page cards parts className="sg-page">
      <Head title={correcting ? 'Correct fields' : request.title} tab="Signature request" back={correcting ? { label: 'Request', onBack: onClose } : { to: '/documents/signing', label: 'Signature requests' }}
        status={correcting ? undefined : <Status tone="none">Draft</Status>} about={[request.number, correcting ? request.title : detail.document?.name.startsWith(request.title) ? null : detail.document?.name].filter(Boolean).join(' · ')}
        actions={preview ? <Button type="primary" onClick={() => setPreview(null)}>Close preview</Button> : correcting ? (
          <><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy === 'save'} disabled={!dirty} onClick={() => void saveOnly()}>Save fields</Button></>
        ) : (
          <><MoreActions items={menu} />{dirty && <Button data-saves loading={busy === 'save'} onClick={() => void saveOnly()}>Save draft</Button>}<Button type="primary" loading={busy === 'send'} onClick={() => void send()}>Send for signature</Button></>
        )} />
      <Notice of={[problem && { tone: 'bad', title: problem, action: paper ? <Button data-saves loading={busy === 'send'} onClick={() => void sendOnPaper()}>Send for paper signature</Button> : refused ? <Button onClick={() => void navigate(`/o/member_contact/${refused}`)}>Open their record</Button> : undefined }, preview && { tone: 'info', title: `This is what ${shownTo?.name ?? ''} sees` }, suggestions.data?.safetyHold && { tone: 'warn', title: 'Safety hold: only the member may sign, and nothing is sent to them.' }]} />
      <Columns side={preview ? <Side title="Message">{shownTo?.message || settings.message || 'No message'}</Side> : fieldSide ? <div className="sg-fieldside">{fieldSide}</div> : proposals.length ? <div className="sg-fieldside"><SuggestedFields list={proposals} names={new Map(recipients.map((r) => [r.local, r.name]))} colors={colorOf} onKeep={keep} onDrop={(p) => setProposals((l) => l.filter((x) => x !== p))} onClear={() => setProposals([])} /></div> : (
        <>
          <Side title="Recipients" extra={!correcting && <Dropdown menu={{ items: addItems }} trigger={['click']}><Button size="small" icon={<Icon name="plus" />}>Add</Button></Dropdown>}>
            {!recipients.length && <Nothing title="No recipients" />}
            <ul className="sg-people">
              {[...recipients].sort((a, b) => (a.position ?? 1) - (b.position ?? 1)).map((s) => (
                <li key={s.local}>
                  <span className={`ss-sig-dot ss-sig-c${colorOf.get(s.local) ?? 0}`} aria-hidden />
                  <span className="sg-name"><b>{s.name || 'Unnamed'}</b><small>{[s.position, ROLE_LABEL[s.role], KIND_LABEL[s.kind], s.kind !== 'staff' && !s.email && !s.phone && s.role !== 'in_person' ? 'No email or phone' : null, s.wait_days ? `Waits ${s.wait_days} ${s.wait_days === 1 ? 'day' : 'days'}` : null, s.only_when ? 'Only for one answer' : null].filter(Boolean).join(' · ')}</small></span>
                  {!correcting ? <Dropdown trigger={['click']} menu={{ items: [{ key: 'edit', label: 'Edit recipient', onClick: () => setEditing(s) }, { key: 'remove', label: 'Remove', danger: true, onClick: () => { setRecipients((l) => l.filter((x) => x.local !== s.local)); setBoxes((l) => l.filter((b) => b.signer !== s.local)); touch(); } }] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${s.name || 'recipient'}`} /></Dropdown> : <span />}
                </li>
              ))}
            </ul>
            {suggestions.data?.why && <p className="l-quiet l-small">Can sign: <Tooltip title={suggestions.data.why}><span tabIndex={0}>{suggestions.data.short}</span></Tooltip></p>}
          </Side>
          {!correcting && steps.length > 1 && (
            <Side title="Signing order">
              {settings.order_mode === 'parallel' ? <p className="l-quiet l-small">Everyone at the same time.</p> : (
                <ol className="sg-order">{steps.map((n) => <li key={n}>{recipients.filter((r) => r.role !== 'copy' && (r.position ?? 1) === n).map((r) => <span key={r.local}>{r.name}</span>)}</li>)}</ol>
              )}
            </Side>
          )}
          {!correcting && (
            <Fold title="Settings" summary={settings.order_mode === 'parallel' ? 'All at once' : 'In order'}>
              <Form layout="vertical">
                <Form.Item label="Title"><Input value={settings.title} maxLength={200} onChange={(e) => set('title', e.target.value)} /></Form.Item>
                <Form.Item label="Signing order"><Choose value={settings.order_mode} onChange={(v) => set('order_mode', v)} options={[{ value: 'sequential', label: 'In order' }, { value: 'parallel', label: 'All at once' }]} /></Form.Item>
                <Form.Item label="Identity check"><Select value={settings.identity_check} onChange={(v) => set('identity_check', v)} options={identityOptions(detail.ways, 'request')} /></Form.Item>
                <Form.Item label="Message" extra="No health information."><Input.TextArea value={settings.message} maxLength={2000} autoSize={{ minRows: 2, maxRows: 5 }} onChange={(e) => set('message', e.target.value)} /></Form.Item>
                <Form.Item label="Expires"><DateInput showTime value={settings.expires_at ?? undefined} disabledDate={(d) => d.isBefore(agencyDay(), 'day')} onChange={(v) => set('expires_at', v)} /></Form.Item>
                {days('First reminder after (days)', 'first_reminder_days', 60)}
                {days('Then every (days)', 'remind_every_days', 30)}
                {days('Warn me before it expires (days)', 'expiry_warning_days', 60)}
                {Boolean(request.verbal_allowed) && <Form.Item extra={detail.verbal?.why ?? undefined}><Checkbox checked={settings.verbal_allowed} onChange={(e) => set('verbal_allowed', e.target.checked)}>Allow verbal consent</Checkbox></Form.Item>}
                {recipients.some((r) => r.kind === 'outside') && !(request.member_id && ['consent', 'release', 'to_sign'].includes(request.category ?? '')) && <Form.Item><Checkbox checked={settings.may_pass_on} onChange={(e) => set('may_pass_on', e.target.checked)}>Allow forwarding</Checkbox></Form.Item>}
              </Form>
            </Fold>
          )}
        </>
      )}>
        {!preview && (
          <div className="sg-palette" role="toolbar" aria-label="Fields">
            <Select aria-label="Fields are for" placeholder="Recipient" value={active} onChange={setWho} options={eligible.map((s) => ({ value: s.local, label: <><span className={`ss-sig-dot ss-sig-c${colorOf.get(s.local) ?? 0}`} aria-hidden /> {s.name || 'Unnamed'}</> }))} />
            {/* A phone holds one way to choose a box; a wider screen shows the usual ones, to press or drag. */}
            {!phone && FIRST.map((t) => <Button key={t} draggable onDragStart={(e) => e.dataTransfer.setData('text/field', t)} aria-pressed={tool === t} className={tool === t ? 'is-on' : undefined} onClick={() => setTool(tool === t ? null : t)}>{FIELD_LABEL[t]}</Button>)}
            <Dropdown menu={{ items: paletteMore }} trigger={['click']}><Button className={tool && (phone || !FIRST.includes(tool)) ? 'is-on' : undefined}>{tool && (phone || !FIRST.includes(tool)) ? FIELD_LABEL[tool] : phone ? 'Add field' : 'More fields'} <Icon name="down" size={12} /></Button></Dropdown>
            <Button className={phone ? 'dx-inline' : undefined} onClick={signatureAtEnd}>Signature and date at the end</Button>
            {!correcting && ai && <AiButton loading={suggesting} onClick={() => void suggest()}>Suggest fields</AiButton>}
          </div>
        )}
        {tool && <p className="l-quiet l-small" role="status">Select the place on the page for the {FIELD_LABEL[tool].toLowerCase()} field, or drag it there.</p>}
        {pdf.error ? <Nothing title="Document could not be opened" action={<Button onClick={() => void pdf.refetch()}>Try again</Button>}>{errorText(pdf.error)}</Nothing>
          : <div className="ss-pdf-scroll" tabIndex={0} role="region" aria-label="Pages"><PdfPages data={pdf.data ?? null} overlay={overlay} onLoaded={setPages} /></div>}
      </Columns>
      {editing && <RecipientDrawer value={editing} detail={detail} ordered={settings.order_mode === 'sequential'} asks={boxes.filter((b) => b.name && b.signer !== editing.local && !['date', 'formula', 'payment'].includes(b.type))} identity={identityWords} onClose={() => setEditing(null)} onSave={(next) => { setRecipients((l) => (l.some((x) => x.local === next.local) ? l.map((x) => (x.local === next.local ? next : x)) : [...l, next])); if (!fills(next.role)) setBoxes((l) => l.filter((b) => b.signer !== next.local)); setEditing(null); touch(); }} />}
      <Modal open={anchor !== null} title="Place by words in the text" okText="Add fields" onCancel={() => setAnchor(null)} onOk={() => { if ((anchor ?? '').trim().length < 2) { setAnchorTried(true); return; } void help(anchor!.trim()); setAnchor(null); }}>
        <p>A {FIELD_LABEL[tool ?? 'signature'].toLowerCase()} field is added after each place these words appear.</p>
        <Form layout="vertical" component={false}><Form.Item label="Words in the document" required {...(anchorTried && (anchor ?? '').trim().length < 2 ? { validateStatus: 'error' as const, help: 'Enter at least two characters.' } : {})}><Input autoFocus aria-label="Words in the document" placeholder="Signature:" value={anchor ?? ''} maxLength={80} onChange={(e) => setAnchor(e.target.value)} /></Form.Item></Form>
      </Modal>
      <Modal open={Boolean(links)} title="Delivery history" closable={false} mask={{ closable: false }} footer={<Button type="primary" onClick={() => { setLinks(null); onChanged(); }}>Done</Button>}>
        <LinkList links={(links ?? []).map((l) => ({ ...l, name: l.name ?? recipients.find((r) => r.key === l.signer_id)?.name }))} />
      </Modal>
    </Page>
  );
}
