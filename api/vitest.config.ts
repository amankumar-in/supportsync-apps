import { defineConfig } from 'vitest/config';

// The database tests share a busy machine: a slow moment must not fail a correct test.
export default defineConfig({ test: { testTimeout: 20_000, hookTimeout: 60_000, globalSetup: ['./test/all-tables.ts'], setupFiles: ['./test/way.ts'], env: { WEB_ORIGINS: process.env.WEB_ORIGINS ?? 'http://localhost:5173,http://localhost:5183' } } });
