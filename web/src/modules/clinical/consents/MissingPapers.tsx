// What this member's file still needs, on top of the place: papers nobody signed, papers that end soon and files the program asks for, each with the one button that solves it.
// Under it what was asked already and has not come back. Precedent, looked at on Mobbin on 2026-12-28: Deel's documents to complete.
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { Rows, type RowItem } from '../../../ui/Cards';
import { Panel, Status } from '../../../ui/Page';
import { WaitingRows } from '../../consents/WaitingConsents';
import type { WaitingConsent } from '../../consents/data';
import { AskMember } from '../../documents/files/AskMember';
import { useChecklist } from '../../documents/files/data';
import type { ConsentPanel } from './data';
import { isAscmiType } from './data';
import { ALLOWS, ConsentStatus, untilWords, useAllows, useConsentName } from './words';

/** Which papers of the agency's list nobody signed and nobody was asked for yet. */
export const unsigned = (panel: ConsentPanel, forms: Array<{ types: string[]; waiting: WaitingConsent | null }>) => {
  const asked = new Set(forms.filter((f) => f.waiting).flatMap((f) => f.types)); return panel.checklist.filter((i) => !['active', 'expiring', 'declined'].includes(i.status) && !asked.has(i.type));
};

export function MissingPapers({ panel, today, missing, asked, onAsk, blocked, onRecord }: { panel: ConsentPanel; today: string; missing: ConsentPanel['checklist']; /** Kinds that wait for a signature already. */ asked: Set<string>; /** Left out for somebody who may not ask. */ onAsk?: (type: string) => void; /** The agency's form of this kind has blanks and cannot be sent. */ blocked?: (type: string) => { form: string; blanks: string[] } | null; /** Writes down one that was signed on paper. */ onRecord?: (type: string) => void }) {
  const { can, option } = useMeta(); const id = panel.member.id; const nameOf = useConsentName(); const allows = useAllows(); const [wanted, setWanted] = useState<string | null>(null);
  const files = useChecklist(can('document.view') ? { object: 'member', id, label: panel.member.name } : undefined); const mayAskFile = can('document.create');
  const { ascmi } = panel; const ascmiAsked = asked.has('ascmi_ab133') || asked.has('ascmi_non_ab133');
  const ask = (type: string, words: string) => (onAsk ? <Button size="small" onClick={() => onAsk(type)}>{words}</Button> : undefined);
  // Who may only record writes down what was signed on paper, and the agreement to electronic papers is never sent.
  const sends = can('signature_request.create'); const toSign = (type: string) => ask(type, sends && type !== 'electronic_records' ? 'Ask to sign' : 'Record');
  const ending = panel.consents.filter((c) => c.status === 'expiring' && !asked.has(c.type) && c.type !== 'electronic_records');
  // The title of the list says that they are missing: a word stands only where one ended, was taken back or ends soon.
  const stands = (status: string) => (status === 'not_signed' ? undefined : <ConsentStatus value={status} />); const stuck = missing.filter((i) => !isAscmiType(i.type) && blocked?.(i.type)).map((i) => nameOf(i.type));
  const rows: RowItem[] = [
    ...ending.map((c) => ({ key: c.id, title: nameOf(c.type), note: allows(c), end: <Status tone="warn">{untilWords(c, today)}</Status>, actions: ask(c.type, 'Renew') })),
    ...(ascmi.status !== 'active' && ascmi.status !== 'expiring' && !ascmiAsked ? [{ key: 'ascmi', title: nameOf('ascmi_ab133'),
      note: ascmi.status === 'revoked' ? `Revoked. Ended ${formatDate(ascmi.revocationEffectiveOn)}. Every yes on it now counts as no.` : ascmi.id ? 'Not in effect. Information that needs this consent is not shared until a new form is signed.' : ascmi.message ?? 'Not on file', end: stands(ascmi.status), actions: toSign('ascmi_ab133') }] : []),
    ...missing.filter((i) => !isAscmiType(i.type)).map((i) => {
      const stop = blocked?.(i.type); const row = { key: i.type, title: nameOf(i.type), note: ALLOWS[i.type], end: stands(i.status) };
      if (!stop) return { ...row, actions: toSign(i.type) };
      return { ...row, actions: can('setup.customize') ? <Link to={`/admin/consent-forms/${stop.form}?fill=english`}><Button size="small">Fill in</Button></Link> : onRecord ? <Button size="small" onClick={() => onRecord(i.type)}>Record</Button> : undefined };
    }),
    ...(panel.plain ?? []).map((p) => ({ key: `plain-${p.number}`, title: `${p.name} was signed without its choices`, note: `${p.number}${p.signed_on ? `, signed ${formatDate(p.signed_on)}` : ''}. No consent is on record`, actions: ask(p.type, 'Ask again') })),
    ...(panel.medications ?? []).filter((m) => m.state === 'expired').map((m) => ({ key: `med-${m.id}`, title: `Authorization for ${m.medication}`, note: option('med_authorization', m.authorization)?.label, end: <Status tone="bad">Expired{m.expires ? ` ${formatDate(m.expires)}` : ''}</Status>, to: `/medications/orders/${m.id}` })),
    ...(files.data ?? []).filter((f) => f.state !== 'present').map((f) => ({ key: `file-${f.id}`, title: f.label, note: f.help ?? 'A file the program asks for', end: f.state === 'missing' ? undefined : <Status tone={f.state === 'expiring' ? 'warn' : 'bad'}>{f.state === 'expiring' ? `Ends ${formatDate(f.document?.expires_on)}` : f.state === 'expired' ? `Ended ${formatDate(f.document?.expires_on)}` : 'Not on file'}</Status>, actions: mayAskFile ? <Button size="small" onClick={() => setWanted(f.label)}>Ask for it</Button> : undefined })),
  ];
  return <>{rows.length > 0 && <Panel className="mpp-rows" title="Missing or ending soon" count={rows.length}><Rows label="Missing or ending soon" items={rows} />{stuck.length > 0 && <p className="mpp-intro">{`Cannot be sent yet: ${stuck.join(', ')}. ${can('setup.customize') ? 'Fill in the agency’s form first.' : 'An administrator has to fill in the agency’s form first.'}`}</p>}</Panel>}{wanted !== null && <AskMember member={id} wanted={wanted} onClose={() => setWanted(null)} />}</>;
}

/** What was sent out and has not come back: papers to sign, and files the member was asked to send. */
export function WaitingPapers({ memberId, waiting }: { memberId: string; waiting: WaitingConsent[] }) {
  const { can } = useMeta();
  const q = useQuery({ queryKey: ['member-app', memberId, 'asked'], queryFn: () => api<{ todos: Array<{ id: string; kind: string; title: string; due_on: string | null; status: string }> }>(`/api/members/${memberId}/portal`), enabled: can('document.view') && can('member.view'), retry: false });
  const files = (q.data?.todos ?? []).filter((t) => t.kind === 'upload' && ['open', 'returned', 'call_requested', 'reported'].includes(t.status)); if (!files.length && !waiting.length) return null;
  const late = (t: { due_on: string | null }) => Boolean(t.due_on && t.due_on < agencyToday());
  return (
    <Panel className="mpp-rows" title="Asked, not back yet" count={files.length + waiting.length}>
      <WaitingRows waiting={waiting} />
      {files.length > 0 && <Rows label="Files asked from the member" items={files.map((t) => ({ key: t.id, icon: t.status === 'reported' ? 'ok' : 'file', tone: t.status === 'reported' ? 'good' : 'info', title: t.title, note: t.due_on ? `Due ${formatDate(t.due_on)}` : 'No due date', to: memberAddress(memberId, 'person', 'member-app'),
        end: <Status tone={t.status === 'reported' ? 'good' : late(t) ? 'bad' : 'warn'}>{t.status === 'reported' ? 'Sent, not checked yet' : t.status === 'call_requested' ? 'Asked for a call' : t.status === 'returned' ? 'Returned to the member' : late(t) ? 'Late' : 'Waiting for the member'}</Status> }))} />}
    </Panel>
  );
}
