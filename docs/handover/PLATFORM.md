# Handover: the inner platform (rows PLAT, NFR-142, 146, 154, 234)

Branch `area/daily-work`, December 24, 2026. The rules stand in `CLAUDE.md`; this page says what is left and what to watch.

## Done
- **Agencies apart**: `test/platform/every-surface.db.test.ts` asks every address, action, search and file as another agency; `every-job.db.test.ts` runs every background job with two agencies. The first takes long: `SURFACE_ONLY=<pattern>` asks a part.
- **Encryption**: an agency's own keys, sealed fields and tables (`platform/sealed-fields.ts`, `sealed-tables.ts`), the yearly change, secrets: `docs/setup/encryption-keys.md`.
- **Texts of the audit trail** (`platform/audit-words.ts`): a file or page that shows them takes the entries through `withoutAddresses` first and then asks `wordsOf` or `withWords` with those entries, never all texts.
- **Speed**: `test/speed/reads.db.test.ts`; measured figures in `NFR.md`.
- **Releases**: `api/src/lib/leaving.ts`, health checks in `server/release.py release`, the way back is `server/release.py back`.

## At the next release
1. `SENSITIVE_RECORDS_KEY` must be set, or the server does not start and says so. `SENSITIVE_RECORDS_KEY_OLD`, `BETTER_AUTH_SECRET_OLD` and `DATABASE_POOL` are optional.
2. The first start encrypts what is stored in clear, in pieces, while the server answers. Going back to a version from before December 24 needs `scripts/go-back.js` first (`encryption-keys.md`).
3. The health check and the change of version have not run against the host yet. Watch the first release: the old version must stay until the new one answers at `/health`.

## Left
- PLAT-148, 150, 186: tagged records stand encrypted in the same database, not in one of their own, and the main key is a setting of the server, not in a key service. Both would need another service on the server.
- PLAT-176, 177: encryption of the disk and the backups belongs to the server, not to this code.
- An address of a helper that came with a migration is encrypted at the next start, not at once.

## Not looked at
Loading ahead and changes at once: not on a phone, and not on the real server.
