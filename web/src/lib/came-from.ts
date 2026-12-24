/** The other site this page was reached from, as its host name only. */
export const cameFrom = (): string | undefined => { try { const host = new URL(document.referrer).hostname; return host === window.location.hostname ? undefined : host; } catch { return undefined; } };
