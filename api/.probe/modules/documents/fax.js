// Fax is an integration point: the product records faxes in the send ledger today, and can hand a
// document to a fax service once one is connected. No fax service is connected in this build.
import { beforeLeaving } from '../platform-console/outside.js';
/** STUB. Stands in until a fax service (for example an eFax or Documo account) is connected. It sends nothing. */
export const notConnectedFax = {
    name: 'none',
    connected: false,
    status: () => ({ connected: false, label: 'Not connected', detail: 'No fax service is connected. Send the fax from your fax machine or fax service, then record it here so it appears in the list of sent documents.' }),
    send: async () => { throw new Error('Fax is not connected.'); },
};
let adapter = notConnectedFax;
/** Whatever service is connected, the last check before a page leaves is here. */
export const setFaxAdapter = (next) => { adapter = { ...next, status: () => next.status(), send: async (request) => { await beforeLeaving(request.agencyId, 'fax'); return next.send(request); } }; };
export const faxAdapter = () => adapter;
