// Sends a generated 837P (test usage) to Stedi's sandbox through the app's Stedi claims transport and shows its answer.
// npx tsx --env-file=.env src/scripts/prove-stedi-claim.ts <file.x12>
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { stediTransport } from '../modules/billing/transports.js';

const text = readFileSync(process.argv[2]!, 'utf8');
const result = await stediTransport().send({ name: 'prove.x12', text, sha256: createHash('sha256').update(text).digest('hex'), claimNumbers: [] }, { usage: 'T' });
console.log(JSON.stringify({ ok: result.ok, message: result.message, reference: result.reference ? 'present' : null, response: JSON.stringify(result.response ?? null).slice(0, 800) }, null, 1));
process.exit(0);
