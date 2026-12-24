# The public website

Plain HTML without dependencies. `node site/build.mjs` writes 26 pages into `site/dist`.

| What | Where |
| --- | --- |
| Company name, address, phone, emails, app addresses | `settings.mjs`: the only place. The values come from the environment, because this repository is public |
| Menu, footer, head of every page | `src/layout.mjs` |
| Homepage | `src/pages/home.html` |
| Product, program and company pages | `src/pages/product.mjs`, `programs.mjs`, `company.mjs` |
| Sections and product pieces that pages share | `src/parts.mjs`, `src/pieces/` |
| Where each photo comes from and its license | `src/img/SOURCES.md` |
| How it is served, and how the two forms are emailed | `server/index.mjs`, `server/forms.mjs` (Node only, no packages) |
| Tests of the server | `server/server.test.mjs`: `node --test site/server/server.test.mjs` |

The build stops when a link inside the site leads nowhere. With `--release` it also stops while a setting is missing
(only `COMPANY_ADDRESS`, `COMPANY_PHONE` and `BOOK_URL` may stay empty). Without `BOOK_URL`, "Book a demo" shows a request form
in place of the calendar.

## Putting it online
`Dockerfile`, with this folder as the context. One container on port 8080, `/health` for the health check.
- Build arguments: the names in `settings.mjs`. None is secret.
- Settings of the running server: `SITE_URL` (the www address leads there), `MAIL_TO` (who receives the forms), `MAIL_FROM`,
  `ZEPTOMAIL_TOKEN` (secret) and `ZEPTOMAIL_API_URL`. Without them the site runs, the forms say that the message could not be sent, and the log names what is missing.
- The proxy in front passes the visitor's address on (`CF-Connecting-IP` or `X-Forwarded-For`): the limits against spam count by it.
