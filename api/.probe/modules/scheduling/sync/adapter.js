// The shape every outside calendar (Google Calendar, Microsoft 365) is driven through. The sync
// engine (sync/engine.ts) only talks to this interface, so adding a provider means writing one adapter.
export class ProviderError extends Error {
    status;
    body;
    constructor(status, message, body) {
        super(message);
        this.status = status;
        this.body = body;
    }
}
export async function callJson(fetchImpl, url, init = {}) {
    const res = await fetchImpl(url, init);
    const text = await res.text();
    let body = null;
    try {
        body = text ? JSON.parse(text) : null;
    }
    catch {
        body = text;
    }
    if (!res.ok)
        throw new ProviderError(res.status, `Calendar provider answered ${res.status}`, body);
    return body;
}
