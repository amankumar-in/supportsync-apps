// Every address of the member website that we send names the agency, so that the pages before sign-in say whose website it is, also on a device that has never
// opened it. The short name is the only thing in the address: nothing about the person.
import { publicBaseUrl } from '../scheduling/access.js';

/** A page of the member website, for example `/sign-in`. Without a page: its start, which asks for sign-in and then opens Home. */
export const memberPath = (agency: { slug: string }, page = '') => `/my${page}?agency=${encodeURIComponent(agency.slug)}`;
export const memberLink = (agency: { slug: string }, page = '') => `${publicBaseUrl()}${memberPath(agency, page)}`;
