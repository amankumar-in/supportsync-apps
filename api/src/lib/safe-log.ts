// What the server's log may hold: the kind of request, never who asked, from where, or about whom. An address can carry a record's ID, a search or an email address, and a message of
// the database can carry the value that did not fit. A log line therefore has the pattern of the address, and an error its kind, its code and the place in our code.
import type { FastifyBaseLogger } from 'fastify';

/** The words of an error without the values in it: what stands in quotes or parentheses, addresses and long numbers are left out. */
export const maskValues = (words: string): string => words.replace(/"[^"]*"|'[^']*'|\([^)]*\)/g, '…').replace(/\S+@\S+/g, '…').replace(/https?:\/\/\S+/g, '…').replace(/\+?\d[\d ().-]{5,}\d/g, '…').slice(0, 300);

export interface LoggedError { [key: string]: unknown; type: string; message: string; code?: string; table?: string; constraint?: string; stack: string }
export function safeError(error: Error): LoggedError {
  const e = error as Error & { code?: unknown; table?: unknown; constraint?: unknown }; const word = (v: unknown) => (typeof v === 'string' && /^\w{1,80}$/.test(v) ? v : undefined);
  // The first lines of a stack repeat the message, so only the places are kept.
  const places = String(e.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 12).map((line) => line.trim()).join('\n');
  const code = word(e.code); const table = word(e.table); const constraint = word(e.constraint);
  return { type: e.name || 'Error', message: maskValues(String(e.message ?? '')), ...(code ? { code } : {}), ...(table ? { table } : {}), ...(constraint ? { constraint } : {}), stack: places };
}

const loggedError = (error: unknown): LoggedError => (error instanceof Error ? safeError(error) : { type: 'Error', message: maskValues(String(error)), stack: '' });
/** From here on every line of this request names the agency and the person, by their IDs only. */
const named = new WeakSet<object>();
export function nameInLog(request: { log: FastifyBaseLogger }, agency: string, person: string): void { if (named.has(request)) return; named.add(request); request.log = request.log.child({ agency, person }); }
/** For Fastify's own logger. */
export const safeLogger = {
  serializers: {
    req: (r: { method: string; routeOptions?: { url?: string } }) => ({ method: r.method, route: r.routeOptions?.url ?? 'unknown' }),
    err: loggedError, error: loggedError,
  },
  hooks: {
    // An error logged without words of its own would lend the line its message, as it stands.
    logMethod(this: unknown, given: unknown[], write: (...args: never[]) => void) {
      const [first, words] = given; const bare = first instanceof Error || (typeof first === 'object' && first !== null && (first as { err?: unknown }).err instanceof Error);
      write.apply(this, (bare && words === undefined ? [first, 'Error'] : given) as never[]);
    },
  },
};

/** Everything written with `console` goes the same way. Asked once, when the server starts. */
export function guardConsole(to: Pick<Console, 'log' | 'info' | 'warn' | 'error'> = console): void {
  for (const way of ['log', 'info', 'warn', 'error'] as const) { const write = to[way].bind(to); to[way] = (...given: unknown[]) => write(...given.map((x) => (x instanceof Error ? safeError(x) : x))); }
}
