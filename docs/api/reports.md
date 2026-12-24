# Reports API

Reports, dashboards, schedules, copies for readers outside and required reports.
Code: `api/src/modules/reports/`, routes in `api/src/routes/reports.ts` (required reports are named actions), tests in `api/test/reports/`.

All routes need a signed-in user and the `x-agency-id` header. Errors are `{ code, message, fields? }`; `message` is shown as it is.
Every question runs with the access of the person who asks: the rows are the ones of the record lists (`accessSql` in `platform/engine.ts`).

## A report

`ReportDefinition` (`types.ts`): `object` (record type), `filters`, `match`, `rows` (up to 3), `cols` (up to 2), `measures`, `columns`, `calcs`, `buckets`, `related`, `blocks` (records side by side), `prompts`, `chart`.

| Part | Rule |
|---|---|
| Field path | `payer_id`, `member_id.county`, `calc:age`, `bucket:aging`, `rel:…` |
| Column with `fill` | Names what is missing; each word opens the form of the record at that field. |
| Measure on an amount | Left out for people without `rate.view`, with a line that names it. A tile of one amount is refused, and so is a filter by an amount. |
| `audience` | `internal`, `leadership`, `outside`. Readers who may not see the people behind a number get totals under the small-number rule (`suppress.ts`). |

## Routes

| Route | What it does |
|---|---|
| `POST /api/reports/run`, `POST /api/reports/:id/run` | Runs a definition or a saved report. `dashboard` holds the filter bar, `search` looks in the result, `drill` opens the records of a figure. |
| `POST /api/reports/:id/export`, `POST /api/reports/export` | Excel, CSV or PDF. Needs `data.export`, is logged, and says "Contains PHI" when it names members. |
| `GET /api/reports/library`, `POST /api/reports/library/install` | Ready-made reports; installing adds what is missing and leaves changed copies alone. |
| `/api/reports/folders`, `/api/reports/:id/versions` | Folders with view, edit and manage; versions and going back to one. |
| `POST /api/reports/how-counted` | Filters and definitions of a report in words. |
| `/api/reports/schedules`, `/api/reports/runs` | Sending on a schedule, and the copies made. A link is sent, never the figures. |
| `POST /api/reports/:id/release-requests`, `POST /api/reports/releases/:id/decide` | A copy for somebody outside: asked by one person, approved by another. |
| `/api/dashboards…`, `POST /api/dashboards/run-widget` | Dashboards, their home per role, and the answer of one widget. |

## Adding a ready-made report

1. One entry with `report(…)` in `library.ts`, `library-more.ts` or `library-daily.ts`. Another cut of the same records is a view in `FAMILIES` (`library-views.ts`).
2. A figure that the app already works out is a `fact` in `sources.ts`, with the SQL of the app.
3. Raise `LIBRARY_VERSION` once per release.
4. `new-library.db.test.ts` runs every report and each of its filters. Money, notes and visits also get a line in `money-notes.db.test.ts`.
