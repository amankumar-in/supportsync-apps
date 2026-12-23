# Pages finished by the design rules

A page stands here only when it and everything that opens on it follow `docs/design-rules.md`, on web and phone, in light and dark. "Opened" is what
`e2e/open-all.mjs` opened on it at web and phone width. One line per page, added in the commit that finishes it.

| Page | Finished | Opened (web, phone) | Notes |
| --- | --- | --- | --- |
| `/plan-forms/:id` (completed on the screen) | 2026-12-23 | 1 menu, 9 dialogs by a walk from draft to rejection | `e2e/open-all.mjs` opens only what the state offers; the dialogs were opened one by one |
| `/plan-forms/for`, the list of plan forms on a case and a referral | 2026-12-23 | 1 menu, 1 folded list | |
| `/console/plan-forms`, `/console/plan-forms/:id` | 2026-12-23 | 1 menu, 2 side panels, 2 dialogs | Boxes are decided on web and tablet; a phone only reads |
| Documents (`/documents`, list, grid, Unfiled, Trash) | Dec 23, 2026 | Filter, New, row menus, Share, Details, dialogs, preview, page tools, scan (web, phone; dark on web) | Files list, folders, and sharing |
| Admin, Document settings (`/admin/documents`) | Dec 23, 2026 | Drop-downs and category panel (web, phone) | |
| Document templates (`/documents/templates` and one template) | Dec 23, 2026 | New template, field menu, PDF field mapping (web, phone list) | Template editor seen on web only |
| `/forms`, `/forms/responses`, one form’s responses, `/forms/packets` | 2026-12-23 | Menus, drop-downs, the assign and packet panels (web, phone; light, dark) | |
| `/setup/forms` and the form builder, one completed form | 2026-12-23 | Menus, drop-downs, field panels (web, phone; light, dark) | The builder’s Scoring, Preview, Settings, and Versions tabs keep their earlier card layout |
| `/form/:token` (a member’s private link) | 2026-12-23 | A walk from the list to Thank you (phone, light and dark) | |
