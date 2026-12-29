// Starts a signature request: for a document that is already on file, or from a template for a member.
import { SignatureOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Select, Spin, Typography } from 'antd';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NameSlot } from '../../../ui/Frame';
import { Icon } from '../../../ui/Icon';
import { Link, useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { useOtherPrograms } from '../../../lib/offered';
import type { ListResult } from '../../../lib/types';
import { LookupInput } from '../../../platform/FieldInput';
import { errorText } from '../api';
import { searchBox } from '../../../ui/Choose';
import { Notice } from '../../../ui/Page';
import '../../../styles/documents-files.css';
import { KIND_LABEL, type Suggestion } from './types';
import '../../../styles/documents-sign.css';

export interface StartSigningProps { documentId?: string; /** The file's name, said in the window: on a phone the window covers the file it is about. */ documentName?: string; memberId?: string | null; object?: string; recordId?: string; type?: 'primary' | 'default' | 'text' | 'link'; size?: 'small' | 'middle'; block?: boolean; children?: ReactNode; /** The one button of a list: a plus in the phone's top bar. */ bar?: boolean; /** Opened by the screen that holds it, with no button of its own. */ shown?: { open: boolean; onClose: () => void } }

const keyOf = (s: Suggestion) => `${s.kind}:${s.contact_id ?? s.user_id ?? s.member_id ?? s.name}`;
/** One person signs for the member: ticking the member or a helper unticks the other. Staff and others are not touched. */
const oneForMember = (next: string[], before: string[], options: Suggestion[]) => {
  const forMember = new Set(options.filter((s) => s.kind === 'member' || s.kind === 'helper').map(keyOf));
  const added = next.find((k) => forMember.has(k) && !before.includes(k));
  return added ? next.filter((k) => k === added || !forMember.has(k)) : next;
};

interface Choice { value?: string; label: string; title?: string; options?: Choice[] }
/** Templates under their folders, as on the templates page. Without folders it is a plain list. */
const inFolders = (list: Array<Record<string, unknown>>): Choice[] => {
  const option = (t: Record<string, unknown>) => ({ value: t.id as string, label: String(t.name) });
  const names = [...new Set(list.flatMap((t) => (t.folder ? [String(t.folder)] : [])))].sort((a, b) => a.localeCompare(b));
  const loose = list.filter((t) => !t.folder);
  return !names.length ? list.map(option) : [...names.map((f) => ({ label: f, title: f, options: list.filter((t) => t.folder === f).map(option) })), ...(loose.length ? [{ label: 'No folder', title: 'No folder', options: loose.map(option) }] : [])];
};

export function StartSigningButton({ documentId, documentName, memberId, object, recordId, type = 'default', size = 'middle', block, children, shown, bar }: StartSigningProps) {
  const slot = useContext(NameSlot);
  const { can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [asked, setAsked] = useState(false); const open = shown ? shown.open : asked; const setOpen = (v: boolean) => { setAsked(v); if (!v) shown?.onClose(); };
  const [template, setTemplate] = useState<string | null>(null);
  const [member, setMember] = useState<string | null>(memberId ?? null);
  const [title, setTitle] = useState('');
  // More files to sign together with the first; they are joined, and each keeps its name.
  const [more, setMore] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  useEffect(() => { if (open) { setMember(memberId ?? null); setTemplate(null); setTitle(''); setPicked(null); setProblem(null); setMore([]); setTried(false); } }, [open, memberId]);

  const templates = useQuery({
    queryKey: ['sign-templates'], enabled: open && !documentId && can('document_template.view'),
    queryFn: () => api<ListResult>('/api/o/document_template/query', { json: { filters: [{ field: 'status', op: 'eq', value: 'active' }], pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] } }),
  });
  const sale = object === 'opportunity' ? recordId ?? null : null;
  const suggestions = useQuery({ queryKey: ['esign-suggest', member, sale], enabled: open, queryFn: () => api<{ signers: Suggestion[]; safetyHold: boolean }>(`/api/esign/suggest${member ? `?member=${member}` : sale ? `?opportunity=${sale}` : ''}`) });
  const others = useOtherPrograms('document_template', { member_id: member }, open);
  if (!can('signature_request.create')) return null;

  const options = suggestions.data?.signers ?? [];
  // To start with, the member signs (when there is one); staff add themselves or a helper by ticking them. On a sale's paper the customer's contact and you sign.
  const chosen = picked ?? options.filter((s) => (sale ? true : s.kind === 'member') && !s.blocked).map(keyOf);
  const signable = (templates.data?.records ?? []).filter((t) => (t.kind === 'signable' || t.kind === 'letter') && !others.has(t.id) && !(member && t.consent_type));

  const start = async () => {
    if (!documentId && !template) { setTried(true); return; }
    setBusy(true); setProblem(null);
    try {
      const signers = options.filter((s) => chosen.includes(keyOf(s)) && !s.blocked).map((s, index) => ({ kind: s.kind, name: s.name, email: s.email ?? null, phone: s.phone ?? null, member_id: s.member_id ?? null, contact_id: s.contact_id ?? null, user_id: s.user_id ?? null, relationship: s.relationship ?? null, language: s.language === 'es' ? 'es' : 'en', position: index + 1 }));
      const created = await api<{ id: string }>('/api/esign/requests', { json: { ...(documentId ? (more.length ? { document_ids: [documentId, ...more] } : { document_id: documentId }) : { template_id: template }), member_id: member, object: object ?? null, record_id: recordId ?? null, title: title.trim() || undefined, signers } });
      setOpen(false);
      message.success('Draft created.');
      navigate(`/documents/signing/${created.id}`);
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <>
      {!shown && (bar && slot ? createPortal(<Button type="text" className="ls-plus" icon={<Icon name="plus" />} aria-label="Request signature" onClick={() => setOpen(true)} />, slot) : <Button type={type} size={size} block={block} icon={<SignatureOutlined />} onClick={() => setOpen(true)}>{children ?? 'Send for signature'}</Button>)}
      <Modal open={open} className="dx-dialog" title={documentId ? (documentName ? `Send “${documentName}” for signature` : 'Send for signature') : 'Request signature'} onCancel={() => setOpen(false)} destroyOnHidden okText="Continue" confirmLoading={busy} onOk={() => void start()}>
        <Notice of={[problem && { tone: 'bad', title: problem }, suggestions.data?.safetyHold && { tone: 'warn', title: 'Safety hold: only the member may sign.' }]} />
        <Form layout="vertical">
          {!documentId && (
            <Form.Item label="Template" required {...(tried && !template ? { validateStatus: 'error' as const, help: 'Template is required.' } : {})}>
              <Select<string, Choice> showSearch={searchBox(signable.length)} loading={templates.isLoading} value={template} onChange={setTemplate} placeholder="Select template"
                notFoundContent={templates.isLoading ? <Spin size="small" /> : 'No templates'}
                options={inFolders(signable)} />
            </Form.Item>
          )}
          {documentId && (
            <Form.Item label="Sign together with">
              <LookupInput key={more.length} object="document" placeholder="Add a document" onChange={(id) => { if (id && id !== documentId) setMore((m) => (m.includes(id) || m.length >= 9 ? m : [...m, id])); }} />
              {more.length > 0 && <Button type="link" size="small" onClick={() => setMore([])}>{more.length} added. Remove</Button>}
            </Form.Item>
          )}
          {!documentId && <Form.Item label="Member"><LookupInput object="member" value={member ?? undefined} onChange={(v) => { setMember(v); setPicked(null); }} /></Form.Item>}
          <Form.Item label="Title shown to signers"><Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Form.Item>
          <Form.Item label="Signers" extra={sale ? 'Order forms and BAAs are signed by both sides.' : undefined}>
            {suggestions.isLoading ? <Spin size="small" /> : (
              <>
                <Checkbox.Group className="ss-sig-suggest l-grid l-g8" value={chosen} onChange={(v) => setPicked(oneForMember(v as string[], chosen, options))}>
                  {options.map((s) => (
                    <Checkbox key={keyOf(s)} value={keyOf(s)} disabled={Boolean(s.blocked)}>
                      <span>{s.name}</span>
                      <br /><Typography.Text type={s.blocked ? 'warning' : 'secondary'}>{s.blocked ? `${KIND_LABEL[s.kind]} · ${s.blocked}` : [...new Set([KIND_LABEL[s.kind], s.relationship, s.note].filter(Boolean))].join(' · ')}</Typography.Text>
                      {s.blocked && s.contact_id && <><br /><Link to={`/o/member_contact/${s.contact_id}`} onClick={() => setOpen(false)}>Open their record</Link></>}
                    </Checkbox>
                  ))}
                </Checkbox.Group>
              </>
            )}
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
