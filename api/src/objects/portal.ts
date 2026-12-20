// The member app (the member-facing area under /my) keeps its data in its own tables, not in record types,
// so members and helpers can never reach it through the generic record routes. Importing the file below
// registers those tables before start-up creates them. See modules/portal and docs/api/portal.md.
import '../modules/portal/tables.js';

export {};
