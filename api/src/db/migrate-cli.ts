import { ownerPool } from './owner.js';
import { runMigrations } from './migrate.js';

await runMigrations();
await ownerPool.end();
console.log('Migrations applied');
