// The start of an agency's own address: it opens the member website of that agency. Pages of staff exist only at the SupportSync address.
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router';
import { papi } from './api';

export function OwnHome() {
  const { data, error } = useQuery({ queryKey: ['own-address'], queryFn: () => papi<{ slug: string | null }>('/api/public/own-address'), staleTime: Infinity, retry: 1 });
  if (!data && !error) return null;
  return <Navigate to={data?.slug ? `/my?agency=${encodeURIComponent(data.slug)}` : '/my'} replace />;
}
