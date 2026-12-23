# Pages finished by the design rules

A page stands here only when it and everything that opens on it follow `docs/design-rules.md`, on web and phone, in light and dark. "Opened" is what
`e2e/open-all.mjs` opened on it at web and phone width. One line per page, added in the commit that finishes it.

| Page | Finished | Opened (web, phone) | Notes |
| --- | --- | --- | --- |
| `/care-plans/:id` (draft, approved, returned, reading along) | 2026-12-23 | 29 on web, 30 on phone, and 11 dialogs in both themes | Word selection, comments and accents also on an iPhone in the simulator. A real phone and a screen reader are not tried yet. |
| `/care-plans/:id/thread` | 2026-12-23 | nothing opens on it | |
| `/care-plans/library`, both tabs | 2026-12-23 | 14 and 5 on phone | |
| `/forms/responses/:id` (in progress, completed, signed, pending review, returned, member-reported, another window writes, not found, could not load) | 2026-12-23 | 5 and 2 and 2 on web, 6 and 2 and 2 on phone (menu, dialogs, drop-downs, confirmations) | Returned, pending review, level of care, substance referral and override were looked at with a changed server answer, not with records. The signing password dialog is shared and was not opened. |
| `/forms`, both tabs | 2026-12-23 | 6 and 7 on web and on phone | Owner of a reassessment or plan review needs the new server answer. |
| `/forms/responses` | 2026-12-23 | 4 on web, 4 on phone | |
| `/forms/responses/:id/print`, `/form/:token` (link for a member) | 2026-12-23 | looked at by hand at 1440 and 390 | The member link was not looked at in Spanish. |
