// Consent forms given to a member and not signed yet, with what staff can do about each.
import { handOver } from '../../lib/handed';
import { App, Button } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { errorText } from '../clinical/api';
import { printDocument } from '../documents/api';
import { Rows } from '../../ui/Cards';
import { MoreActions, Status } from '../../ui/Page';
import type { WaitingConsent } from './data';
import { PaperSignature } from './PaperSignature';

/** Rows for a card: each waits for one signature, with the step that gets it. */
export function WaitingRows({ waiting }: { waiting: WaitingConsent[] }) {
  const { can } = useMeta(); const { message } = App.useApp(); const [paper, setPaper] = useState<WaitingConsent | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const manage = can('signature_request.edit') || can('signature_request.create');
  const run = async (key: string, task: () => Promise<unknown>, ok?: string) => { setBusy(key); try { await task(); if (ok) void message.success(ok); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const here = (w: WaitingConsent) => run(w.id, async () => { handOver((await act<{ sign_path: string }>('open_signing_in_person', { request_id: w.id })).sign_path); });
  return (
    <>
      {waiting.length > 0 && <Rows label="Waiting for a signature" items={waiting.map((w) => ({
        key: w.id, icon: 'signature', tone: 'info', title: w.title, note: `${w.signer_name}${w.sent_at ? `, sent ${formatDate(w.sent_at)}` : ''}. ${w.number}`, to: `/documents/signing/${w.id}`,
        end: w.wants_paper ? <Status tone="warn">Wants to sign on paper</Status> : w.staff_explain_needed ? <Status tone="warn">Wants it explained</Status> : <Status tone="info">Waiting for signature</Status>,
        actions: manage && <>
          {w.wants_paper ? <Button data-saves size="small" onClick={() => setPaper(w)}>Record paper signature</Button> : <Button data-saves size="small" loading={busy === w.id} onClick={() => void here(w)}>Sign here now</Button>}
          <MoreActions label={`More actions for ${w.title}`} items={[
            ...(w.wants_paper ? [] : [{ key: 'remind', label: 'Send reminder', onClick: () => void run(w.id, () => api(`/api/esign/requests/${w.id}/remind`, { json: {} }), 'Reminder sent') }]),
            w.wants_paper ? { key: 'screen', label: 'Sign here now', onClick: () => void here(w) } : { key: 'paper', label: 'Record paper signature', onClick: () => setPaper(w) },
            ...(can('feature.print') ? [{ key: 'print', label: 'Print', onClick: () => void run(w.id, () => printDocument(w.document_id)) }] : []),
          ]} />
        </>,
      }))} />}
      {paper && <PaperSignature requestId={paper.id} signerId={paper.signer_id} onClose={() => setPaper(null)} />}
    </>
  );
}
