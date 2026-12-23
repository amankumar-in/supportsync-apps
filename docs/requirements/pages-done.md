# Pages finished by the design rules

A page stands here only when it and everything that opens on it follow `docs/design-rules.md`, on web and phone, in light and dark. "Opened" is what
`e2e/open-all.mjs` opened on it at web and phone width. One line per page, added in the commit that finishes it.

| Page | Finished | Opened (web, phone) | Notes |
| --- | --- | --- | --- |
| `/plan-forms/:id` (completed on the screen) | 2026-12-23 | 1 menu, 9 dialogs by a walk from draft to rejection | `e2e/open-all.mjs` opens only what the state offers; the dialogs were opened one by one |
| `/plan-forms/for`, the list of plan forms on a case and a referral | 2026-12-23 | 1 menu, 1 folded list | |
| `/console/plan-forms`, `/console/plan-forms/:id` | 2026-12-23 | 1 menu, 2 side panels, 2 dialogs | Boxes are decided on web and tablet; a phone only reads |
