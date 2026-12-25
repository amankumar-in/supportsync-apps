import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// The files that rows name lie beside the test database, as long as it lasts, also when a test takes an upload folder of its own.
process.env.KEPT_DIR ??= path.join(tmpdir(), 'supportsync-kept', process.env.TEST_DATABASE_URL ? new URL(process.env.TEST_DATABASE_URL).pathname.slice(1) : 'none');
// The database tests share a busy machine: a slow moment must not fail a correct test.
export default defineConfig({ test: { testTimeout: 20_000, hookTimeout: 60_000, globalSetup: ['./test/all-tables.ts'], setupFiles: ['./test/way.ts'], env: { WEB_ORIGINS: process.env.WEB_ORIGINS ?? 'http://localhost:5173,http://localhost:5183' } } });
