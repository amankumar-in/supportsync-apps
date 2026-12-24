# The public website

Plain HTML without dependencies. `node site/build.mjs` writes 26 pages into `site/dist`.

| What | Where |
| --- | --- |
| Company name, address, phone, emails, app addresses, contact form | `settings.mjs`: the only place. The values come from the environment, because this repository is public |
| Menu, footer, head of every page | `src/layout.mjs` |
| Homepage | `src/pages/home.html` |
| Product, program and company pages | `src/pages/product.mjs`, `programs.mjs`, `company.mjs` |
| Sections and product pieces that pages share | `src/parts.mjs`, `src/pieces/` |
| Where each photo comes from and its license | `src/img/SOURCES.md` |
| How it is served, and where the contact form goes | `server/site.conf.template` |

The build stops when a link inside the site leads nowhere. With `--release` it also stops while a setting is missing.
Without `BOOK_URL`, "Book a demo" shows a request form in place of the calendar.

Before the site goes online: a lawyer reads the privacy policy and the terms (`company.mjs`), which are drafts.
