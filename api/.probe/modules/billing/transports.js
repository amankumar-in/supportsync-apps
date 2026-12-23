// How a claim file leaves the building. Each transport takes the exact file text and says what
// happened. Nothing is sent unless a person with the right permission asks for it.
/** A person downloads the file and uploads it to the payer or clearinghouse themselves. */
export const downloadTransport = {
    key: 'download', label: 'Download and upload by hand',
    ready: () => ({ ok: true, message: 'Download the file, upload it to the payer or clearinghouse, then mark the batch as sent.' }),
    send: async () => ({ ok: true, reference: null, message: 'Marked as sent by hand.' }),
};
export const STEDI_CLAIMS_URL = 'https://healthcare.us.stedi.com/2024-04-01/change/medicalnetwork/professionalclaims/v3/raw-x12-submission';
export const STEDI_INSTITUTIONAL_URL = 'https://healthcare.us.stedi.com/2024-04-01/change/medicalnetwork/institutionalclaims/v1/raw-x12-submission';
/** Facility claims go to their own address; the file's version says which kind it holds. */
const stediUrl = (text) => (text.includes('005010X223') ? STEDI_INSTITUTIONAL_URL : STEDI_CLAIMS_URL);
/**
 * Stedi clearinghouse, raw X12 claim submission. One claim per request. The file's SHA-256 is sent
 * as the Idempotency-Key so a retry of the same file can never create a second claim.
 */
export function stediTransport(apiKey = process.env.STEDI_API_KEY, fetchImpl = fetch) {
    return {
        key: 'stedi', label: 'Stedi clearinghouse',
        ready: () => (apiKey ? { ok: true, message: 'Connected with the Stedi key on this server.' } : { ok: false, message: 'The Stedi connection is not set up on this server (no API key). Download the file instead, or ask your administrator.' }),
        async send(file) {
            if (!apiKey)
                return { ok: false, reference: null, message: 'The Stedi connection is not set up on this server.' };
            let response;
            try {
                response = await fetchImpl(stediUrl(file.text), {
                    method: 'POST', headers: { Authorization: apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': file.sha256 },
                    body: JSON.stringify({ x12: file.text }), signal: AbortSignal.timeout(60_000),
                });
            }
            catch (error) {
                return { ok: false, reference: null, message: `The clearinghouse could not be reached (${error.message}). Nothing was sent; you can try again.` };
            }
            const body = await response.json().catch(() => null);
            if (response.status === 409)
                return { ok: false, duplicate: true, reference: null, message: 'The clearinghouse is still working on an earlier attempt to send this same file. Wait a minute and check again.', response: body };
            if (!response.ok)
                return { ok: false, reference: null, message: `The clearinghouse did not accept the file (${response.status}): ${body?.message ?? 'no reason given'}.`, response: body };
            const errors = Array.isArray(body?.errors) ? body.errors : [];
            if (errors.length)
                return { ok: false, reference: body?.claimReference?.correlationId ?? null, message: `The clearinghouse found problems: ${errors.map((e) => e.description ?? e.message ?? JSON.stringify(e)).join(' ')}`, response: body };
            return { ok: true, reference: body?.claimReference?.correlationId ?? body?.controlNumber ?? null, message: 'Received by the clearinghouse. This is not the payer’s acceptance; that arrives later as a claim acknowledgment.', response: body };
        },
    };
}
/** Placeholder for a direct secure file transfer to a payer. The connection details are a per-payer setup task. */
export const sftpTransport = {
    key: 'sftp', label: 'Secure file transfer (SFTP)',
    ready: () => ({ ok: false, message: 'Secure file transfer is not set up yet. It needs the payer’s host, account and a signed trading partner agreement. Download the file instead.' }),
    send: async () => ({ ok: false, reference: null, message: 'Secure file transfer is not set up yet. Nothing was sent.' }),
};
const overrides = new Map();
/** For tests and for adding a transport without changing this file. */
export const registerTransport = (transport) => { overrides.set(transport.key, transport); };
export function transportFor(key) {
    const custom = overrides.get(key);
    if (custom)
        return custom;
    if (key === 'stedi')
        return stediTransport();
    if (key === 'sftp')
        return sftpTransport;
    return downloadTransport;
}
export const transportStatus = () => ['download', 'stedi', 'sftp'].map((key) => { const t = transportFor(key); return { key, label: t.label, ...t.ready() }; });
