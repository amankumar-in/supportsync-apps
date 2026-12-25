// Consent forms given to a member and not signed yet, with what staff can do about each.
import { MoreOutlined } from '@ant-design/icons';
import { App, Button, Card, Dropdown, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { errorText } from '../clinical/api';
import { printDocument } from '../documents/api';
import { useConsentOptions, type WaitingConsent } from './data';
import { PaperSignature } from './PaperSignature';

export function WaitingConsents({ memberId }: { memberId: string }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const options = useConsentOptions(memberId);
  const [paper, setPaper] = useState<WaitingConsent | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const list = options.data?.waiting ?? [];
  if (!list.length && !paper) return null;
  const manage = can('signature_request.edit') || can('signature_request.create');
  const run = async (key: string, task: () => Promise<unknown>, ok?: string) => { setBusy(key); try { await task(); if (ok) void message.success(ok); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  return (
    <Card className="cl-card cl-card-flush cl-no-print" title="Waiting for signature">
      <ul className="clc-checklist">
        {list.map((w) => (
          <li key={w.id} className="cn-waiting">
            <span>
              <Link to={`/documents/signing/${w.id}`}><strong>{w.title}</strong></Link> {w.wants_paper && <Tag color="orange" variant="outlined">Paper requested</Tag>}{w.staff_explain_needed && <Tag color="orange" variant="outlined">Needs staff explanation</Tag>}
              <Typography.Text type="secondary" className="cn-sub">{w.number} · {w.signer_name}{w.sent_at ? ` · Sent ${formatDate(w.sent_at)}` : ''}</Typography.Text>
            </span>
            {manage && (
              <span className="cn-waiting-actions">
                {w.wants_paper ? <Button data-saves size="small" onClick={() => setPaper(w)}>Record paper signature</Button>
                  : <Button data-saves size="small" loading={busy === w.id} onClick={() => void run(w.id, async () => { void navigate((await act<{ sign_path: string }>('open_signing_in_person', { request_id: w.id })).sign_path); })}>Sign in person</Button>}
                <Dropdown trigger={['click']} menu={{ items: [
                  w.wants_paper ? { key: 'screen', label: 'Sign in person', onClick: () => void run(w.id, async () => { void navigate((await act<{ sign_path: string }>('open_signing_in_person', { request_id: w.id })).sign_path); }) } : { key: 'paper', label: 'Record paper signature', onClick: () => setPaper(w) },
                  ...(can('feature.print') ? [{ key: 'print', label: 'Print', onClick: () => void run(w.id, () => printDocument(w.document_id)) }] : []),
                  ...(w.wants_paper ? [] : [{ key: 'remind', label: 'Send reminder', onClick: () => void run(w.id, () => api(`/api/esign/requests/${w.id}/remind`, { json: {} }), 'Reminder sent') }]),
                ] }}><Button size="small" icon={<MoreOutlined />} aria-label={`More actions for ${w.title}`} /></Dropdown>
              </span>
            )}
          </li>
        ))}
      </ul>
      {paper && <PaperSignature requestId={paper.id} signerId={paper.signer_id} onClose={() => setPaper(null)} />}
    </Card>
  );
}
