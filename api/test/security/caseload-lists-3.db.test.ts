// The last third of the addresses that caseload.db.test.ts asks: no list, whichever way it is asked, shows a member outside the caseload.
process.env.CASELOAD_HALF = 'lists';
process.env.LISTS_PART ??= '3/3';
await import('./caseload.db.test.js');
export {};
