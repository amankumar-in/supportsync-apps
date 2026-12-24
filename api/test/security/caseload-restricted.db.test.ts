// The second half of the question in caseload.db.test.ts: a member with a case in a program with a sensitive tag. No answer that tells who the member is names the program, and none holds a word of a closed record.
process.env.CASELOAD_HALF = 'restricted';
await import('./caseload.db.test.js');
export {};
