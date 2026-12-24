// Every address of the member website that we send names the agency, so that the pages before sign-in say whose website it is, also on a device that has never
// opened it. The short name is the only thing in the address: nothing about the person.
import { ownAddresses } from '../../lib/own-addresses.js';
import { publicBaseUrl } from '../scheduling/access.js';

/** A page of the member website, for example `/sign-in`. Without a page: its start, which asks for sign-in and then opens Home. */
export const memberPath = (agency: { slug: string }, page = '') => `/my${page}?agency=${encodeURIComponent(agency.slug)}`;
/** At the agency's own address where it has one (messaging/own-domain.ts), otherwise at ours. */
export const memberSite = (agency: { slug: string }): string => ownAddresses.of(agency.slug) ?? publicBaseUrl();
export const memberLink = (agency: { slug: string }, page = '') => `${memberSite(agency)}${memberPath(agency, page)}`;
/** The same words with every link to an agency's own address turned into ours, for a message that must not show whose it is. */
export const neutralLinks = (text: string): string => ownAddresses.all().reduce((t, a) => t.replaceAll(`https://${a.host}`, publicBaseUrl()), text);
/** Whether an address in a message is one of our pages, at our address or an agency's own. */
export const isOurPage = (url: string): boolean => [publicBaseUrl(), ...ownAddresses.all().map((a) => `https://${a.host}`)].some((o) => url.startsWith(`${o}/`));
