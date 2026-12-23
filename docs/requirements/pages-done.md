# Pages finished by the design rules

A page stands here only when it and everything that opens on it follow `docs/design-rules.md`, on web and phone, in light and dark. "Opened" is what
`e2e/open-all.mjs` opened on it at web and phone width. One line per page, added in the commit that finishes it.

| Page | Finished | Opened (web, phone) | Notes |
| --- | --- | --- | --- |
| Charges `/billing/charges` with its tabs, charge panel, correction, entry, step dialogs | 2026-12-23 | 16, 21 | tabs To approve, Ready, On hold, Missing, Filing deadline, On claim, Finished, Not billable, All |
| Enter charges, Charge batches, Holds on groups, Staff service review, Billing rules (`/billing/charges?tab=…`) | 2026-12-23 | holds 6, rules 11 on web; the rest looked at by hand on web and phone | |
| My billing fixes `/billing/fixes` | 2026-12-23 | nothing opens on it; looked at on web and phone | |
