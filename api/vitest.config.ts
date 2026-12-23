import { defineConfig } from 'vitest/config';

// The database tests share a busy machine: a slow moment must not fail a correct test.
export default defineConfig({ test: { testTimeout: 20_000, hookTimeout: 60_000, globalSetup: ['./test/all-tables.ts'], setupFiles: ['./test/way.ts'] } });
