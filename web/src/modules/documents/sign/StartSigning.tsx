// Starts a signature request: for a document that is already on file, or from a template for a member.
import { SignatureOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Modal, Select, Spin, Tag, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import type { ListResult } from '../../../lib/types';
import { LookupInput } from '../../../platform/FieldInput';
import { errorText } from '../api';
import { KIND_LABEL, type Suggestion } from './types';
import '../../../styles/documents-sign.css';

export interface StartSigningProps { documentId?: string; memberId?: string | null; object?: string; recordId?: string; type?: 'primary' | 'default' | 'text' | 'link'; size?: 'small' | 'middle'; block?: boolean; children?: ReactNode }

const keyOf = (s: Suggestion) => `${s.kind}:${s.contact_id ?? s.user_id ?? s.member_id ?? s.name}`;

export function StartSigningButton({ documentId, memberId, object, recordId, type = 'default', size = 'middle', block, children }: StartSigningProps) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [template, setTemplate] = useState<string | null>(null);
  const [member, setMember] = useState<string | null>(memberId ?? null);
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => { if (open) { setMember(memberId ?? null); setTemplate(null); setTitle(''); setPicked(null); setProblem(null); } }, [open, memberId]);

  const templates = useQuery({
    queryKey: ['sign-templates'], enabled: open && !documentId && can('document_template.view'),
    queryFn: () => api<ListResult>('/api/o/document_template/query', { json: { filters: [{ field: 'status', op: 'eq', value: 'active' }], pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] } }),
  });
  const suggestions = useQuery({ queryKey: ['esign-suggest', member], enabled: open, queryFn: () => api<{ signers: Suggestion[]; safetyHold: boolean }>(`/api/esign/suggest${member ? `?member=${member}` : ''}`) });
  if (!can('signature_request.create')) return null;

  const options = suggestions.data?.signers ?? [];
  // To start with, the member signs (when there is one); staff add themselves or a helper by ticking them.
  const chosen = picked ?? options.filter((s) => s.kind === 'member' && !s.blocked).map(keyOf);
  const signable = (templates.data?.records ?? []).filter((t) => t.kind === 'signable' || t.kind === 'letter');

  const start = async () => {
    if (!documentId && !template) { setProblem('Choose the template to sign.'); return; }
    setBusy(true); setProblem(null);
    try {
      const signers = options.filter((s) => chosen.includes(keyOf(s)) && !s.blocked).map((s, index) => ({ kind: s.kind, name: s.name, email: s.email ?? null, phone: s.phone ?? null, member_id: s.member_id ?? null, contact_id: s.contact_id ?? null, user_id: s.user_id ?? null, relationship: s.relationship ?? null, language: s.language === 'es' ? 'es' : 'en', position: index + 1 }));
      const created = await api<{ id: string }>('/api/esign/requests', { json: { ...(documentId ? { document_id: documentId } : { template_id: template }), member_id: member, object: object ?? null, record_id: recordId ?? null, title: title.trim() || undefined, signers } });
      setOpen(false);
      message.success('Draft request created. Check who signs and where, then send it.');
      navigate(`/documents/signing/${created.id}`);
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <>
      <Button type={type} size={size} block={block} icon={<SignatureOutlined />} onClick={() => setOpen(true)}>{children ?? 'Send for signature'}</Button>
      <Modal open={open} title={documentId ? 'Send this document for signature' : 'New signature request'} onCancel={() => setOpen(false)} destroyOnHidden okText="Continue" confirmLoading={busy} onOk={() => void start()}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form layout="vertical">
          {!documentId && (
            <Form.Item label="Template" required extra="Documents to sign and letters that are in use. To sign a file you already have, open it in Documents and choose “Send for signature”.">
              <Select showSearch={{ optionFilterProp: 'label' }} loading={templates.isLoading} value={template} onChange={setTemplate} placeholder="Choose a template"
                notFoundContent={templates.isLoading ? <Spin size="small" /> : 'No templates are in use yet. Add one under Documents, Templates.'}
                options={signable.map((t) => ({ value: t.id, label: String(t.name) }))} />
            </Form.Item>
          )}
          {!documentId && <Form.Item label="Member" extra="Their details are merged into the document, and the signed copy is filed with them."><LookupInput object="member" value={member ?? undefined} onChange={(v) => { setMember(v); setPicked(null); }} /></Form.Item>}
          <Form.Item label="Title" extra="Leave empty to use the name of the document."><Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Form.Item>
          <Form.Item label="Who signs" extra={documentId ? 'You can change this on the next screen.' : 'A signature line is drawn at the end of the document for each person you tick. You can add an outside party on the next screen.'}>
            {suggestions.isLoading ? <Spin size="small" /> : (
              <>
                {suggestions.data?.safetyHold && <Alert type="warning" showIcon title="This member has a safety hold. Only the member may sign." className="ss-gap-bottom" />}
                <Checkbox.Group className="ss-sig-suggest" value={chosen} onChange={(v) => setPicked(v as string[])}>
                  {options.map((s) => (
                    <Checkbox key={keyOf(s)} value={keyOf(s)} disabled={Boolean(s.blocked)}>
                      <span>{s.name} <Tag variant="filled">{KIND_LABEL[s.kind]}</Tag></span>
                      <br /><Typography.Text type={s.blocked ? 'warning' : 'secondary'}>{s.blocked ?? [s.relationship, s.note].filter(Boolean).join(' · ')}</Typography.Text>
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
