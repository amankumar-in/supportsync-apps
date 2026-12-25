// The server starts here. What Node made of the code while it was built (scripts/build.mjs) is used again, so that loading 1,400 files takes less of the time in which nobody can work.
import { enableCompileCache } from 'node:module';
import { fileURLToPath } from 'node:url';

enableCompileCache(fileURLToPath(new URL('../dist/.compiled', import.meta.url)));
await import('./server.js');
