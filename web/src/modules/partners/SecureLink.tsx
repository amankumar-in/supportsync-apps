// The secure link of one outgoing referral: where it went, until when it works, who opened it.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { formatDateTime } from '../../lib/format';
import type { RecordRow } from '../../lib/types';
import { Facts, Fold, Folds, MoreActions, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import '../../styles/partners.css';

interface Links { links: Array<{ id: string; to_address: string; basis: 'agreement' | 'consent'; expires_at: string; created_by: string; created_at: string; revoked_at: string | null; revoked_by: string | null; state: 'open' | 'expired' | 'revoked' }>; openings: Array<{ id: string; by_name: string; by_email: string; opened_at: string; shown: boolean }> }
const TONE = { open: 'good', expired: 'warn', revoked: 'none' } as const; const WORD = { open: 'Active', expired: 'Expired', revoked: 'Revoked' };
export function SecureLinkSection({ referral, edit }: { referral: RecordRow; edit: boolean }) {
  const { modal, message } = App.useApp(); const client = useQueryClient(); const q = useQuery({ queryKey: ['partners', 'links', referral.id], queryFn: () => act<Links>('get_partner_links', { referral_id: referral.id }) }); const [link, ...earlier] = q.data?.links ?? []; if (!link) return null; const live = !referral.closed_on; const openings = q.data!.openings;
  const run = (name: string, words: string) => act(name, { referral_id: referral.id }).then(() => { message.success(words); void client.invalidateQueries({ queryKey: ['partners', 'links', referral.id] }); }, (e: Error) => { message.error(e.message); });
  const send = () => modal.confirm({ title: 'Send a new secure link?', content: `It goes to ${link.to_address}. The earlier link stops working.`, okText: 'Send link', onOk: () => run('send_partner_link', 'Link sent') });
  return (
    <Section title="Secure link" extra={edit && live && <span className="l-iflex l-g8">{link.state === 'open' && <MoreActions label="More actions of the link" items={[{ key: 'r', label: 'Revoke link', danger: true, onClick: () => modal.confirm({ title: 'Revoke this link?', content: 'The organization can no longer open the referral.', okText: 'Revoke link', okButtonProps: { danger: true }, onOk: () => run('revoke_partner_link', 'Link revoked') }) }]} />}<Button data-saves onClick={send}>Send new link</Button></span>}>
      <Facts items={[['Status', <Status key="s" tone={live ? TONE[link.state] : 'none'}>{live ? WORD[link.state] : 'Referral closed'}</Status>], ['Sent to', <span key="t" className="l-any">{link.to_address}</span>], ['Sent', `${formatDateTime(link.created_at)}, ${link.created_by}`], link.state === 'revoked' ? ['Revoked', `${formatDateTime(link.revoked_at!)}, ${link.revoked_by}`] : [link.state === 'open' ? 'Expires' : 'Ended', formatDateTime(link.expires_at)], ['Sharing basis', link.basis === 'agreement' ? 'Agreement on file' : 'Member’s consent']]} />
      {openings.length === 0 ? <p className="pn-quiet">Not opened yet</p> : <ul className="cr-lines">{openings.slice(0, 3).map((o) => <Opening key={o.id} o={o} />)}</ul>}
      {(openings.length > 3 || earlier.length > 0) && <Folds>
        {openings.length > 3 && <Fold title="Earlier openings" summary={String(openings.length - 3)}><ul className="cr-lines">{openings.slice(3).map((o) => <Opening key={o.id} o={o} />)}</ul></Fold>}
        {earlier.length > 0 && <Fold title="Earlier links" summary={String(earlier.length)}><ul className="cr-lines">{earlier.map((l) => <li key={l.id}><div><b>{l.to_address}</b><small>{l.revoked_at ? `Replaced or revoked by ${l.revoked_by}` : 'Expired'}</small></div><span className="cr-when">{formatDateTime(l.created_at)}</span></li>)}</ul></Fold>}
      </Folds>}
    </Section>
  );
}
const Opening = ({ o }: { o: Links['openings'][number] }) => <li><div><b>{`Opened by ${o.by_name}`}</b><small>{o.shown ? o.by_email : `${o.by_email}, no member information shown`}</small></div><span className="cr-when">{formatDateTime(o.opened_at)}</span></li>;
