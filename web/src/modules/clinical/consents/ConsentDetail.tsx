// One consent, read in a panel: how it stands and what it allows on top, then who signed it and how, then what left the agency because of it.
import { Button } from 'antd';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Rows } from '../../../ui/Cards';
import { Facts, Notice, Section } from '../../../ui/Page';
import { usePickLabel } from '../shared';
import { AB133_QUESTIONS, isAscmiType, PERMISSION_LABEL, useDisclosures, type ConsentRow } from './data';
import { DisclosureRows } from './DisclosureLog';
import { ConsentStatus, contactWords, isLive, PermissionAnswer, untilWords, useAllows } from './words';

export function ConsentDetail({ consent, today, onRevoke, onEnd, onAgain, canEdit, note, paper }: { note?: string; consent: ConsentRow; today: string; onRevoke: () => void; onEnd: () => void; /** Asks for a new one of the same kind. */ onAgain?: () => void; canEdit: boolean; /** Print and send a copy, when the signed paper is on file. */ paper?: React.ReactNode }) {
  const { personName } = useMeta(); const label = usePickLabel(); const allows = useAllows(); const live = isLive(consent); const ascmi = isAscmiType(consent.type); const c = consent;
  const day = (d: string | null | undefined) => (d ? formatDate(d) : null);
  const facts = ([
    ['Kind', label('consent_type', c.type)], ['Title', c.title], ['Form and edition', c.form_number && `${c.form_number}${c.form_edition ? `, ${c.form_edition}` : ''}`],
    ['Date signed', day(c.signed_on)], ['Date received', day(c.received_on)], ['Signed by', (c.signers ?? []).map((s) => label('consent_signer', s)).join(', ')], ['Signer name', c.signer_name],
    ['Relationship to member', label('relationship', c.signer_relationship)], ['Basis', c.consent_basis ?? (c.signed_on && c.signature_request_id && c.type !== 'electronic_records' ? 'Not recorded at the time' : null)], ['Legal authority', c.legal_rep_authority && 'On file'], ['Signer determined by', c.determined_by && personName(c.determined_by)],
    ['Substance use treatment', typeof c.child_treatment === 'boolean' && `${c.child_treatment ? 'Yes' : 'No'}${c.determined_by ? `, answered by ${personName(c.determined_by)}` : ''}`],
    ['Signature method', label('consent_method', c.method)], ['Collected by', c.collected_by && personName(c.collected_by)],
    ['Signed copy', c.document_id ? <Link to={`/documents?doc=${c.document_id}`} target="_blank">Open the signed copy</Link> : c.document_ref], ['Witness', c.witness], ['Recording', c.recording_ref], ['Reminder date', live && day(c.reminder_on)],
    ...(c.type === 'release_of_information' ? [['Information covered', (c.categories ?? []).map((k) => label('disclosure_category', k)).join(', ')], ['Recipient', c.recipient_name], ['Purpose', c.purpose]] : []), ['Notes', c.notes && <span className="l-pre">{c.notes}</span>],
  ] as Array<[string, React.ReactNode]>).filter(([, v]) => Boolean(v));
  return (
    <div className="mpp-stack">
      <div className="mpp-head">
        <span><ConsentStatus value={c.status} /> {c.signed_on && untilWords(c, today)}</span>
        <span className="mpp-acts">{paper}{onAgain && <Button onClick={onAgain}>{live ? 'Renew' : 'Ask again'}</Button>}{canEdit && live && <><Button onClick={onEnd}>End consent</Button><Button data-saves danger onClick={onRevoke}>Record revocation</Button></>}</span>
      </div>
      <Notice of={[
        c.revocation_effective_on && { tone: 'bad', title: `Revoked. Ended ${formatDate(c.revocation_effective_on)}.`, why: `Signed ${formatDate(c.revocation_signed_on)}, received ${formatDate(c.revocation_received_on)}, ${label('consent_method', c.revocation_method).toLowerCase()}${c.revocation_form ? `, form ${c.revocation_form}` : ''}.${ascmi ? ' Every yes on it now counts as no.' : ''}` },
        note && { tone: 'warn', title: note }, c.ended_on && { tone: 'warn', title: `Ended ${formatDate(c.ended_on)}`, why: c.ended_reason }, c.superseded_on && { tone: 'info', title: `Replaced by a newer one on ${formatDate(c.superseded_on)}` },
        c.status === 'expired' && { tone: 'warn', title: 'Not in effect', why: 'Information that needs this consent is not shared until a new form is signed.' },
      ]} />
      {!(ascmi && c.choices) && allows(c) && <p className="mpp-says">{allows(c)}</p>}
      {ascmi && c.choices && (
        <Section title="What may be shared">
          <Rows items={[...Object.entries(c.choices).map(([k, v]) => ({ key: k, title: PERMISSION_LABEL[k] ?? k, end: <PermissionAnswer value={c.status === 'revoked' ? 'No (revoked)' : v} /> })), { key: 'contact', title: 'Text or phone contact', end: contactWords(c) }]} />
        </Section>
      )}
      <Section title="The paper"><Facts items={facts} /></Section>
      {ascmi && c.criteria && <Section title="Which form was used"><Facts items={AB133_QUESTIONS.map((q) => [q.label, c.criteria?.[q.key] === true ? 'Yes' : c.criteria?.[q.key] === false ? 'No' : 'No answer'])} /></Section>}
      <SharedUnder consent={c} />
    </div>
  );
}

/** What left the agency because of this consent. */
function SharedUnder({ consent }: { consent: ConsentRow }) {
  const { can } = useMeta(); const query = useDisclosures(can('disclosure.view') ? consent.member_id : undefined); const rows = (query.data?.disclosures ?? []).filter((d) => d.consent_id === consent.id);
  return rows.length ? <Section title="Shared because of this consent" count={rows.length}><DisclosureRows rows={rows} /></Section> : null;
}
