// Restricted leads and requests that this person may open with a reason, by number only, under the list that leaves them out.
import { useQuery } from '@tanstack/react-query';
import { Fragment } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';

export function RestrictedLeads({ object }: { object: 'lead' | 'crm_request' }) {
  const { data } = useQuery({ queryKey: ['restricted-leads', object], queryFn: () => act<{ records: Array<{ id: string; number: string }> }>('list_restricted_leads', { object }) });
  if (!data?.records.length) return null;
  return <p className="ss-quiet">{object === 'lead' ? 'Restricted leads' : 'Restricted requests'}: {data.records.map((r, n) => <Fragment key={r.id}>{n > 0 && ', '}<Link to={`/o/${object}/${r.id}`}>{r.number}</Link></Fragment>)}</p>;
}
