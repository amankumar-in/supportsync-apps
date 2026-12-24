// How a claim file leaves the building. Each transport takes the exact file text and says what
// happened. Nothing is sent unless a person with the right permission asks for it.

export interface TransportFile { name: string; text: string; sha256: string; claimNumbers: string[] }
export interface TransportResult {
  ok: boolean;
  /** Reference the other side gave back (a correlation or confirmation number). */
  reference: string | null;
  message: string;
  response?: unknown;
  /** The other side says it has seen this exact request before. */
  duplicate?: boolean;
}
export interface Transport {
  key: 'download' | 'stedi' | 'sftp';
  label: string;
  /** Can this transport send right now, and if not, what is missing? */
  ready(): { ok: boolean; message: string };
  send(file: TransportFile, options: { usage: 'T' | 'P' }): Promise<TransportResult>;
}

/** A person downloads the file and uploads it to the payer or clearinghouse themselves. */
export const downloadTransport: Transport = {
  key: 'download', label: 'Download and upload by hand',
  ready: () => ({ ok: true, message: 'Download the file, upload it to the payer or clearinghouse, then mark the batch as sent.' }),
  send: async () => ({ ok: true, reference: null, message: 'Marked as sent by hand.' }),
};

export const STEDI_CLAIMS_URL = 'https://healthcare.us.stedi.com/2024-04-01/change/medicalnetwork/professionalclaims/v3/raw-x12-submission';

export const STEDI_INSTITUTIONAL_URL = 'https://healthcare.us.stedi.com/2024-04-01/change/medicalnetwork/institutionalclaims/v1/raw-x12-submission';
/** Facility claims go to their own address; the file's version says which kind it holds. */
const stediUrl = (text: string) => (text.includes('005010X223') ? STEDI_INSTITUTIONAL_URL : STEDI_CLAIMS_URL);

/**
 * Stedi clearinghouse, raw X12 claim submission. One claim per request. The file's SHA-256 is sent
 * as the Idempotency-Key so a retry of the same file can never create a second claim.
 */
export function stediTransport(apiKey: string | undefined = process.env.STEDI_API_KEY, fetchImpl: typeof fetch = fetch): Transport {
  return {
    key: 'stedi', label: 'Stedi clearinghouse',
    ready: () => (apiKey ? { ok: true, message: 'Connected with the Stedi key on this server.' } : { ok: false, message: 'SupportSync has no connection to Stedi here yet. Use another way of sending.' }),
    async send(file) {
      if (!apiKey) return { ok: false, reference: null, message: 'The Stedi connection is not set up on this server.' };
      let response: Response;
      try {
        response = await fetchImpl(stediUrl(file.text), {
          method: 'POST', headers: { Authorization: apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': file.sha256 },
          body: JSON.stringify({ x12: file.text }), signal: AbortSignal.timeout(60_000),
        });
      } catch (error) {
        return { ok: false, reference: null, message: `The clearinghouse could not be reached (${(error as Error).message}). Nothing was sent; you can try again.` };
      }
      const body = await response.json().catch(() => null) as Record<string, any> | null;
      if (response.status === 409) return { ok: false, duplicate: true, reference: null, message: 'The clearinghouse is still working on an earlier attempt to send this same file. Wait a minute and check again.', response: body };
      if (!response.ok) return { ok: false, reference: null, message: `The clearinghouse did not accept the file (${response.status}): ${body?.message ?? 'no reason given'}.`, response: body };
      const errors = Array.isArray(body?.errors) ? body!.errors : [];
      if (errors.length) return { ok: false, reference: body?.claimReference?.correlationId ?? null, message: `The clearinghouse found problems: ${errors.map((e: any) => e.description ?? e.message ?? JSON.stringify(e)).join(' ')}`, response: body };
      return { ok: true, reference: body?.claimReference?.correlationId ?? body?.controlNumber ?? null, message: 'Received by the clearinghouse. This is not the payer’s acceptance; that arrives later as a claim acknowledgment.', response: body };
    },
  };
}

/** A payer's own server is a trading partner connection (edi/adapter.ts), which a batch uses by itself. This entry only says so to an agency that chose secure file transfer as its usual way and has no connection for the payer. */
export const sftpTransport: Transport = {
  key: 'sftp', label: 'Secure file transfer (SFTP)',
  ready: () => ({ ok: false, message: 'Add the payer’s server under Health plan files, File setup. Until then, download the file.' }),
  send: async () => ({ ok: false, reference: null, message: 'Secure file transfer is not set up yet. Nothing was sent.' }),
};

const overrides = new Map<string, Transport>();
/** For tests and for adding a transport without changing this file. */
export const registerTransport = (transport: Transport) => { overrides.set(transport.key, transport); };
export function transportFor(key: string): Transport {
  const custom = overrides.get(key);
  if (custom) return custom;
  if (key === 'stedi') return stediTransport();
  if (key === 'sftp') return sftpTransport;
  return downloadTransport;
}
export const transportStatus = () => (['download', 'stedi', 'sftp'] as const).map((key) => { const t = transportFor(key); return { key, label: t.label, ...t.ready() }; });
