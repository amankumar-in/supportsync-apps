# SupportSync engineering guide

Read this before changing anything. Research digests are in `docs/research/` (01 to 10). The originals are in `../research/` and are never modified.

## Rules from the owner (non-negotiable)
- UI is **Ant Design 6**. **Never use inline styles** (`style=` is banned by ESLint). Style with CSS files under `web/src/styles` using Ant Design CSS variables (`var(--ant-color-primary)` and so on).
- Every module targets the best product in its category, with its subfeatures (calendar = Google Calendar). The checklist is `docs/research/10-best-in-class-benchmarks.md`. A thin version is not done.
- Agencies (clients) must be able to reshape the product to their workflows: labels, fields, dropdown values, layouts, stages, workflows, automation, roles. Prefer configuration data over hard-coded behaviour.
- Fictional data only (names start `ZZTEST`). No secrets in the repository; secrets live in `.env` files (git-ignored) and in Coolify.
- Plain language in every label and message. No jargon, no developer words shown to users. US English, US formats.
- Never invent a rule, rate, deadline or route. Where research marks something unconfirmed, the product stores it as a setting marked "not confirmed" instead of a fact.

## Layout
- `api/` Node 22+, Fastify 5, Postgres, zod, Better Auth. `npm run dev` (port 4310; 3100 is often taken by other local projects), `npm run typecheck`, `npm test` (vitest).
- `web/` React 19, Vite, Ant Design 6, TanStack Query, react-router 7. Port 5183, proxies `/api` to the API.

## API: the record engine
Every record type ("object") is defined once in `api/src/objects/*.ts` with `defineObject({...})` (see `platform/types.ts`). From that definition the platform creates the table `o_<key>` (`platform/ddl.ts`, additive only), and serves:
- `POST /api/o/:object/query` list with `q`, `filters[{field, op, value}]`, `match`, `sort`, `page`, `pageSize`
- `GET|PATCH|DELETE /api/o/:object/:id`, `POST /api/o/:object`, `/bulk`, `/export`, `/import`, `/aggregate`, `/lookup`, `/:id/history`, `/:id/activity`, `/:id/related-counts`, `/views`
- `GET /api/meta` returns objects (with the agency's custom fields and overrides applied), dropdown lists, people, permissions.

In server code use `listRecords / getRecord / createRecord / updateRecord / deleteRecord / aggregate` from `platform/engine.ts`. They enforce permissions (`<object>.view|create|edit|delete`), record access (own / team / all), validation, sensitive-field masking and write the audit trail. Pass `{ system: true }` only for work the system does on its own behalf.
- Column names are snake_case. Records carry `id, agency_id, owner_id, custom, created_at, created_by, updated_at, updated_by, deleted_at`. Deletes are soft.
- Dropdown lists: `definePicklist` in `objects/picklists.ts` (or the module's own file). Mark `locked` when logic or an outside standard depends on the values.
- Business rules on save go in `hooks.beforeSave / afterSave`. Throw `badRequest('plain message')`.
- React to saves anywhere with `onRecordEvent(listener)`.
- Use `now()` from `lib/clock.ts`, never `new Date()` for "current time" (the server clock can be wrong). Use `query()` / `transaction()` from `db/client.ts` for SQL, always with parameters, always filtered by `agency_id`.
- Routes with their own logic live in `api/src/routes/<module>.ts` and are registered in `routes/index.ts`. Start every handler with `const ctx = await requireMember(request)` and check permissions with `assertCan(ctx, '...')`. Add new special permissions to `platform/permissions.ts` and to the role templates in `platform/default-roles.ts`.
- New record types: add the file to `objects/index.ts`. Navigation groups in use: crm, care, work, clinical, scheduling, documents, billing, compliance, workforce, setup, exchange, messaging, reports.
- Errors: `lib/errors.ts` (`badRequest, forbidden, notFound, conflict`). Messages are shown to users as written.

## Tests
`npm test` runs vitest. Each module that has logic (EDI, units, recurrence, clocks) needs unit tests with fictional data. Tests that need a database create their own (`TEST_DATABASE_URL`).

## Tables that are not record types
A module that needs its own table (logs, queues, tokens) calls `registerDdl("create table if not exists ...")` from `platform/ddl.ts` at import time. Do not add drizzle migrations for module tables (several people generating migrations at once collide).
Give it an `agency_id`, or name it in `db/shared-tables.ts`: the rule that keeps agencies apart is put on it at the next start.

## Design standard
The owner approved the look on 2026-12-23. It is built once and shared: `web/src/styles/design.css` (every color, font, size, space and corner by name, and the
parts every page uses), `web/src/theme.ts` (hands those values to Ant Design), and `web/src/ui/`:

| Part | Use |
| --- | --- |
| `Frame` | The menu, top bar and phone bar. The agency app and the console stand in it. |
| `Page`, `Head`, `Columns`, `Side`, `Section` | A page: title at one fixed place, status beside it, actions at the right edge; work on the left and what is about it on the right (320 px). |
| `Back` | The way back from a record. It shows in the top bar, never above or beside the title. |
| `Lead`, `Fold`, `Facts` | Three levels: the state with its reason and the one thing to do; the work; quiet lines that open in place. |
| `Status`, `Count`, `Stages`, `Who`, `Nothing` | One status per item; totals; where something stands; who a screen is about; nothing to show. |
| `Icon` | Every icon, by what it means. `icons.tsx` only translates the older Ant Design names until each screen has moved. |
| `Chart`, `TimeChart` | Every chart. `TimeChart` is for measurements of one person over time, with what happened in between. |
| `useSize` | web, tablet (sideways, up to 1220 px), upright (up to 900), phone (up to 600), when CSS alone is not enough. |

- **Five layouts.** List; record (`Columns`); document; canvas (`Page fill`: calendar, inbox, boards); form in a side panel. A long form is a document.
- **Color.** Blue is for what can be pressed. Coral is for where you are, what is new, and what AI or the system prepared. Crimson is for errors and late
  work only; work that is not finished is amber. Totals are gray. One solid button per screen, at the right edge; only `…` stands after it.
- **Text.** Eight sizes: 44 hero, 30 greeting, 26 title, 20 lead and figures, 16 section, 14 body, 13 second line, 12 tag. No capitals as decoration.
- **Spaces.** 4, 8, 12, 16, 24, 32, 48.
- **Late work** has a clock or warning icon. A ticked box means done, never something still to do.
- **Upright tablet and phone:** the right column goes under the main one, in documents too; only the next step stays above, as one line.
- **Never folded or hidden:** allergies, risk alerts, errors, deadlines, and Sign out on the member website, at every width.
- **A fact stands once** on a screen: not in a tab and again in the right column, not in the lead and again in a setting.
- `npm run lint` counts hand-typed sizes, colors and widths per file (`scripts/check-style.mjs`). A count may only go down; a new file starts at zero.
  After moving a screen run `npm run style:lower`.

## Web: how screens are built
- Entry: `web/src/App.tsx` (theme, sign-in, public pages), `shell/AppShell.tsx` (menu, header search, notifications, routes).
- Generic screens for every record type: `platform/ObjectListPage.tsx` (search, filter builder, saved views, column chooser, board, bulk edit, import, export), `platform/RecordPage.tsx` (highlights, stage path, details, related lists, history, activity; a record with many parts, such as a member, shows them as places: `platform/Places.tsx`), `platform/RecordForm.tsx` (drawer form generated from the layout), `platform/FieldInput.tsx` and `platform/FieldValue.tsx` (one input and one display per field type; reuse them, do not hand-roll inputs for record fields).
- Dedicated screens live in `web/src/modules/<name>/`. Each module has an `index.tsx` that calls `registerModule({ routes, nav })` and, to add buttons, banners or tabs to a record page, `registerRecordExtras('<object>', (record, def) => ({ actions, banner, tabs }))`. Add one line `import './<name>';` to `modules/index.ts`. A record type whose definition has `route: '/x'` is linked from the menu to that route once a module registers it.
- Data: `lib/api.ts` (`api()`, `download()`), `lib/records.ts` (`useRecords`, `useRecord`, `useSaveRecord`, `useAggregate`, `useInvalidateRecords`), `lib/meta.tsx` (`useMeta()` gives record types, dropdown lists, people, `can(permission)`), `lib/format.ts`.
- Ant Design 6 only (`antd`). v6 names: `Alert title=`, `Drawer size=`, `Space orientation=`, `Select showSearch={{ optionFilterProp: 'label' }}`, `Tag variant`, `Timeline items[{ icon, content }]`, `destroyOnHidden`. Use `App.useApp()` for `message`, `modal`, `notification`.
- **No inline styles, ever** (`style=` fails lint). Add classes to a CSS file under `web/src/styles/` (one file per module, imported by the module) and use tokens such as `var(--ant-color-primary)`, `var(--ant-color-border-secondary)`, `var(--ant-border-radius-lg)`. Never hard-code colours that must change in dark mode.
- Every screen must work from 360 px wide phones to wide desktops (`Grid.useBreakpoint()`), in light and dark, with keyboard and screen reader (labels on icon buttons, visible focus), and must have loading, empty and error states. Hide or disable what the person's role cannot do (`can('...')`), and show the server's plain-language error message when a call fails.
- Checks before you finish: `npm run typecheck`, `npm run lint`, `npm run build` in `web/`, and look at the screen: `cd e2e && node --env-file=../api/.env look.mjs /your/path` saves screenshots to `e2e/shots/` (set `WIDTH=390` for a phone); read the PNGs and fix what looks wrong.

## Row visibility and guards on record types
- `restrictedField: 'sensitive'` hides flagged rows from people without `phi.sensitive` (except the author).
- `rowFilter: (ctx, param) => 't.calendar_id in (...)'` adds any other visibility rule; it applies to lists, search, totals, reports, exports and direct links.
- `hooks.beforeDelete` stops deletes (signed notes, sent claims).
- New special permissions go in `platform/permissions.ts` and the role templates in `platform/default-roles.ts`. Existing agencies' standard roles only gain permissions for NEW record types automatically; for a new special permission also update existing roles in a start-up step of your module.
