// A service the way people read it: the code billers know, and what it is in words. One place for every list, page and dialog of billing.
import { useQuery } from '@tanstack/react-query';
import { act } from '../cards/data';
import { codeText, type Coded } from './shared';

interface Named { code: string; modifiers: string[]; name: string }

/** Gives the name of a service: of the code with exactly its modifiers, else of the closest entry whose modifiers it has. Null when no table has it. */
export function useServiceName(): (row: Coded) => string | null {
  const names = useQuery({ queryKey: ['billing', 'service-names'], queryFn: () => act<{ names: Named[] }>('get_service_names', {}), staleTime: 600_000 }).data?.names ?? [];
  return (row) => {
    const [first, ...rest] = codeText(row).replace(/^Rev /, '').split(/[\s,]+/); if (!first) return null;
    const fits = names.filter((n) => n.code === first && n.modifiers.every((m) => rest.includes(m))).sort((a, b) => b.modifiers.length - a.modifiers.length);
    return fits[0]?.name ?? null;
  };
}

/** `short` leaves out what stands in brackets, for a list. `inline` keeps code and name on one line of text. */
export function Service({ row, short, inline, none = 'No code' }: { row: Coded; short?: boolean; inline?: boolean; none?: string }) {
  const nameOf = useServiceName(); const code = codeText(row); const full = nameOf(row); const name = short && full ? full.replace(/\s*\([^)]*\)/g, '') : full;
  if (!code) return <>{none}</>;
  return <><span className="bl-code">{code}</span>{name && (inline ? <> <span>{name}</span></> : <span className={short ? 'bl-under bl-two' : 'bl-under'} title={full ?? undefined}>{name}</span>)}</>;
}
