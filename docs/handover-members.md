# Handover: members and intake (branch `area/members`)

## Done, tested and pushed
- **Member record** (`objects/care.ts`): per-number call, voicemail and text answers; confidential phone; declined email; inactive reason and date; how a death is learned; former names searchable and used in duplicate matching; "Other addresses" (`member_address`, can link a family member or helper, and then takes name, relationship and phone from there, `modules/members/addresses.ts`); next of kin and "their own member record" on family and helpers; note category and alert; quick add (required fields first, "All fields" opens the rest).
- **SSN, employer, occupation, grade** are off the form until an admin turns them on (`offByDefault` on a field).
- **One rule for address and phone**: `memberReach(member, 'print'|'mail'|'plan_file'|'screen')` in `api/src/modules/members/contact-use.ts`. Already used by letters, statements, plan forms, the plan return file, records requests, health summaries and the registry. Any new place that shows or sends an address asks it. Builder 5 was told.
- Design rules (`design/rules`) are merged. Full test suite has **not** been run since; the suites for members, casework, clinical, intake, platform, billing, exchange, documents, planforms, compliance, health-exchange, immunizations, portal and assistant passed when each change was made.

## Half done
- Page check of the member list and record against `docs/design-rules.md`: `e2e/open-all.mjs` run on the list and two records before the other-address link. Looked at: record overview, edit panel, quick add on phone. Not looked at: Record tab with the new lists, sticky note with alert, contact dialog with "Do not call", dark mode. Nothing added to `docs/requirements/pages-done.md` yet. Findings not mine or generic: "Clear" controls smaller than 32px on phones in every form; the member Tasks popover shows two solid buttons; "Contact used" drop-down has a search box for one choice.
- `tracker.csv` is not updated for this work.

## Next, in order (open rows of `docs/requirements/04-members-and-intake.md`)
1. Helpers and proxy grants (MEMB-048 to 066): `portal/service.ts` `saveGrant` has the checks half written and no route calls it. Needs proof, checker and approver, same-person refusal, adult "chosen by the member" consent link, expiry reminder job, relationship map.
2. Referral inbox and intake (067 to 105): default owner and backup per program, unopened escalation, how it arrived, required elements, decline reasons, side-by-side source document, waitlist, program-restricted visibility.
3. Duplicates (106 to 114): "same / different / not sure" decision with a review task, data-quality list.
4. Populations of Focus checklist (115 to 131): needs careful judgment; criteria are in the research folder. Only a qualified person ticks; software never does.
5. Episodes, care teams, caseloads, outreach cadence, decline, conferences (139 to 232).

## Points from others
- The manager's point on `member_address` versus `member_contact` is done (the link above).
- Closing staff tasks when a member's to-do is verified or canceled belongs to builder 9 (member website). CRM, organizations, contacts, leads and follow-up dates belong to builder 6.
- `routes/crm.ts` has one edit of ours (former-name duplicate match); builder 6 must keep it.
- `member.pcp_name` and `pcp_organization_id` stay the owner of the primary care provider.
- Coverage is read with `resolveCoverage`, member balance with `memberAccount`, messaging consent with `decide`, sharing with `canDisclose`. Only `intake/loop.ts` writes `loop_status`.

## Saves time
- In a model hook use `ctx.system` to tell a system write; the `system_write` symbol is not set by ordinary system calls.
- Test env: export `TEST_DATABASE_URL` (and `TEST_REPORTS_DATABASE_URL`), then `npx vitest run test/members`. Several suites against one empty database at once can fail with "tuple concurrently updated"; run `--no-file-parallelism` then.
- New databases log "New modules could not be added to packages" (`pc_catalog_key` missing) once at first start; not investigated, not caused by this work.
- The dev app can take more than seven seconds to draw on a busy machine; `open-all.mjs` copes, a fixed-wait screenshot script did not. Unset `STATE` or the script does not sign in.
