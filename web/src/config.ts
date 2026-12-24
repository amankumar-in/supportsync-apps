// In development the API is reached through the Vite proxy (same origin). In production the API has its own address.
const built: string = import.meta.env.VITE_API_URL ?? '';
const end = (host: string) => host.split('.').slice(-2).join('.');
/** The page stands at an agency's own address for its member website. Our app and our API always share a domain, because the sign-in cookie needs it, so another domain is an agency's. */
export const OWN_ADDRESS = built !== '' && end(new URL(built, window.location.href).hostname) !== end(window.location.hostname);
/** At an agency's own address the API answers under the same address. */
export const API_URL: string = OWN_ADDRESS ? '' : built;
