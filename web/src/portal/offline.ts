// The safety plan kept on this phone, by the member's own choice (PORT-177). It is one small page with the plan's words
// and the crisis numbers, shown by /my-offline-sw.js when there is no signal. Removing it leaves nothing behind.
export interface KeptPlan { name: string; date: string; text: string }
export interface CardWords { title: string; offline: string; call988: string; call911: string }

const CACHE = 'my-safety';
const FLAG = 'ss-safety-kept';
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export const canKeep = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'caches' in window;
export const isKept = () => { try { return localStorage.getItem(FLAG) === '1'; } catch { return false; } };

function card(plans: KeptPlan[], words: CardWords, lang: string): string {
  const call = (tel: string, label: string) => `<a href="tel:${tel}">${escape(label)}</a>`;
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(words.title)}</title>
<style>:root{color-scheme:light dark}body{font:18px/1.5 system-ui,sans-serif;margin:0;padding:16px;max-width:36rem}a{display:block;margin:12px 0;padding:14px;border:2px solid;border-radius:8px;text-align:center;font-weight:600}p{white-space:pre-wrap}</style>
<p>${escape(words.offline)}</p><h1>${escape(words.title)}</h1>${call('988', words.call988)}${call('911', words.call911)}${plans.map((p) => `<h2>${escape(p.name)}</h2><p>${escape(p.text)}</p>`).join('')}`;
}

/** Saves the card, or writes it again with today's words. False when this browser cannot. */
export async function keepPlan(plans: KeptPlan[], words: CardWords, lang: string): Promise<boolean> {
  if (!canKeep()) return false;
  try {
    await navigator.serviceWorker.register('/my-offline-sw.js', { scope: '/my' });
    await (await caches.open(CACHE)).put('/my-safety-card', new Response(card(plans, words, lang), { headers: { 'content-type': 'text/html; charset=utf-8' } }));
    localStorage.setItem(FLAG, '1');
    return true;
  } catch { return false; }
}

export async function forgetPlan(): Promise<void> {
  try { localStorage.removeItem(FLAG); } catch { /* nothing was kept */ }
  if (!canKeep()) return;
  await caches.delete(CACHE).catch(() => false);
  await (await navigator.serviceWorker.getRegistration('/my').catch(() => undefined))?.unregister();
}
