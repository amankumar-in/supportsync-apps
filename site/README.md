# Public website

The marketing site of SupportSync: static pages, apart from the staff app in `web/`.

- `npm install`, `npm run dev` or `npm run build` and `npm run preview` (port 4330), `npm run check`.
- `SITE_URL` (this site) and `APP_URL` (sign in and demo booking) are the only addresses, set in the environment (`.env.example`). No address stands in the code.
- Menu and footer: `src/content/navigation.ts`. Colors, sizes and type: `src/styles/global.css`.
- Pictures and their licenses: `IMAGES.md`.
- Only features that the product has. No customers, quotes, numbers or certifications that are not real, and no health plan by name.
