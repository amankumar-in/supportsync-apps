// A member with a case in a program with a sensitive tag, asked as in caseload.db.test.ts, first half of the addresses. No answer that tells who the member is names the program, and none holds a word of a closed record.
process.env.CASELOAD_HALF = 'restricted';
process.env.LISTS_PART ??= '1/2';
await import('./caseload.db.test.js');
export {};
