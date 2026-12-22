// The browser tab names the page. Never a person: tab titles are kept in the browser's history.
export const APP_NAME = 'SupportSync';
export const pageTitle = (page?: string | null) => (page && page !== APP_NAME ? `${page} · ${APP_NAME}` : APP_NAME);
export function setPageTitle(page?: string | null) { document.title = pageTitle(page); }
