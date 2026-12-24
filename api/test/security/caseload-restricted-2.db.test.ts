// The second half of the addresses of caseload-restricted.db.test.ts.
process.env.CASELOAD_HALF = 'restricted';
process.env.LISTS_PART ??= '2/2';
await import('./caseload.db.test.js');
export {};
