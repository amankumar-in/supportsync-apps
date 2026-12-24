// Notifications that this browser shows, for the settings page and for the card in the chat.
import { api } from './api';

const bytes = (value: string) => { const pad = '='.repeat((4 - (value.length % 4)) % 4); const raw = atob((value + pad).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map((c) => c.charCodeAt(0))); };
/** Kept in this browser, because a push arrives without the app and cannot ask the account. */
export const setPushSound = (on: boolean) => { if ('caches' in window) void caches.open('supportsync-notices').then((c) => c.put('/sound', new Response(on ? 'on' : 'off'))).catch(() => undefined); };
export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Asks the browser, and tells the server where to send. The refusal of the browser is an error with a sentence for the person. */
export async function pushOn(publicKey: string): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Your browser did not allow notifications. Change this in the browser’s site settings.');
  const registration = await navigator.serviceWorker.register('/messaging-sw.js'); await navigator.serviceWorker.ready;
  await api('/api/messaging/push/subscribe', { json: (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) })).toJSON() });
}
export async function pushOff(): Promise<void> {
  const sub = await (await navigator.serviceWorker.getRegistration('/messaging-sw.js'))?.pushManager.getSubscription(); await sub?.unsubscribe();
  await api('/api/messaging/push/unsubscribe', { json: sub ? { endpoint: sub.endpoint } : {} });
}
