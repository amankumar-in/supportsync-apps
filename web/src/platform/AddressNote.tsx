// Said under a phone number or email while it is typed: it already stands on another record (a household phone, a duplicate member, a number typed for the wrong person).
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { recordPath } from './FieldValue';

interface Uses { people: Array<{ object: string; id: string; name: string }>; more: number }
/** `was`: the saved value, about which nothing new is said. */
export function AddressNote({ channel, value, was, id }: { channel: 'sms' | 'email'; value: unknown; was?: unknown; id?: string }) {
  const text = String(value ?? '').trim(); const whole = channel === 'sms' ? text.replace(/\D/g, '').length >= 10 : /^\S+@\S+\.\S+$/.test(text); const [settled, setSettled] = useState('');
  useEffect(() => { const t = window.setTimeout(() => setSettled(whole && text !== String(was ?? '') ? text : ''), 400); return () => window.clearTimeout(t); }, [text, whole, was]);
  const { data } = useQuery({ queryKey: ['who-uses', channel, settled, id], enabled: Boolean(settled), staleTime: 60_000, retry: false, queryFn: () => api<Uses>('/api/actions/who_uses_address', { json: { channel, address: settled, id: id ?? null } }) });
  if (!settled || !data || (!data.people.length && !data.more)) return null;
  return <span role="status" className="ss-address-note">Also on {data.people.map((p, i) => <span key={p.id}>{i > 0 && ', '}<Link to={recordPath(p.object, p.id)} target="_blank">{p.name}</Link></span>)}{data.more > 0 && `${data.people.length ? ' and ' : ''}${data.more} other ${data.more === 1 ? 'record' : 'records'}${data.people.length ? '' : ' you cannot open'}`}</span>;
}
