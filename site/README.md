# The public website

Plain HTML without dependencies. `node site/build.mjs` writes 28 pages into `site/dist`.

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
(only `COMPANY_ADDRESS`, `COMPANY_PHONE` and `DEMO_TIMES` may stay empty).

"Book a demo" is a request form. With `DEMO_TIMES=on` in the build and `APP_API` on the server, `src/demo.js` shows the open times of
the booking page "demo" of our own app in its place, and `server/demo.mjs` books there. Contact messages and requests then become records in the app too.
The email always goes out, and when the app does not answer, the visitor gets the request form.

## The learning site

`src/learning` is the page at `/learning/`: help videos, courses, learning paths and each person's progress. It is for signed-in staff, and
SupportSync administrators change the content on the pages themselves. The pages ask the app's server (`/api/learning`), so the running
server needs `LOGIN_URL` and the public address of that server in `LEARNING_API` (or `APP_API`), and the app's server needs `PUBLIC_SITE_URL`
set to this website. Videos are in a private Cloudflare R2 bucket, so releases never touch them.

## Putting it online
`Dockerfile`, with this folder as the context. One container on port 8080, `/health` for the health check.
- Build arguments: the names in `settings.mjs`. None is secret.
- Settings of the running server: `SITE_URL` (the www address leads there), `MAIL_TO` (who receives the forms), `MAIL_FROM`,
  `ZEPTOMAIL_TOKEN` (secret) and `ZEPTOMAIL_API_URL`. `APP_API` (address of the app's server) is for the open times and may stay empty. Without the mail settings the site runs, the forms say that the message could not be sent, and the log names what is missing.
- The proxy in front passes the visitor's address on (`CF-Connecting-IP` or `X-Forwarded-For`): the limits against spam count by it.
