# Handover: telehealth, AI and integrations

State on 2026-12-23, branch `area/telehealth`. It holds `main` up to b62d1ff7. Joinable code: b4e50b63; only this page came after it.
Open requirements with their proof are in `docs/requirements/tracker.csv` (TELE, and PLAT-229 to 233).

## Done
- **Video visits** (`modules/visits`): waiting room, identity, place and consent checks, outcome, recording with everyone's agreement, transcripts, AI note draft, dictations, settings. Staff and member screens, web and phone.
- **Group visits** (`visits/group.ts`): each member is confirmed for themselves, and consent is checked for everybody enrolled (`membersOn` in `who.ts`). Attendance stays on the calendar's roll call and the text in the group notes.
- **Return file**: what counts as a contact is in `exchange/contacts.ts`. Plan files and referrals out now belong to another builder.
- **Integrations** (Admin, Integrations; `modules/integrations`): every connection with state, last exchange, failures, check and errors. Administrators and Operators are told once when one stops working. X12 files are collected hourly or daily (`edi/collect-job.ts`).

## Left, in this order
1. **AI across the app. Read through, nothing changed yet.** The chat, checked citations, "Write with AI" and prepared drafts work. Still to build:
   - "Wrong answer" on an AI answer (TELE-233): a review item for the Operator, whose status the reporter can see. The console holds no member data, so send the reason, the sources cited and the run, never the answer text.
   - A number about a rule that has no citation passes the check (`guidance/citations.ts` skips lines without a link) (TELE-160).
   - "Not yet researched" for a plan without documents (TELE-165), and no writing or translating of consent and notice wording (TELE-181).
   - Prepared drafts never expire (TELE-221; the research default of 14 days is not confirmed).
   - The session note draft (scribe) in `test/assistant/one-member.db.test.ts`.
2. **When they reach `main`**: signing on the member's own phone during a visit (b856edc9), walked from start to end on a phone (TELE-041); and `portalJoin` for the group roster (21c0f9cd), whose version is to be kept.
3. **Other telehealth rows**: keyboard and screen reader (TELE-016), phone visits through the agency's line (047) and dial-in (012, 078), which need a phone service, group size (036; a room holds 6 people), service code from the billing rules (067, 115).
4. **Integrations**: HL7 version 2 feeds (PLAT-232), agreement status of the services SupportSync connects for all agencies (PLAT-229).
5. Rows for the visit pages in `pages-done.md` and `screen-precedents.md`.

The owner has a second list of possible cuts (video, transcript and AI setting extras). Start none of those before the decision. TELE rows marked removed or merged in the tracker stay as they are.

## Known faults and limits
- A prepared draft checks that the reader may open the member, not the record it was made from (`ai/drafts.ts`, `list_ai_drafts` and `draftFor`). Someone with the co-sign permission could read a draft about a claim they may not open. Found by reading the code, not tried. Fix this first.
- Speech, the AI provider, payers and file transfer were tried only with simulators or test servers. No real connection has been checked.
- The Integrations page was looked at in light mode only, on web and phone. The help text for it was not walked.
- `test/scheduling/service.db.test.ts`, "outside calendar sync", fails now and then.
- `capture.db.test.ts` was reported with 4 failures. It passes 7 of 7 here and on a copy of `main`. The older test file fails 4 times against this branch, because wording and what other participants see changed on purpose, so code and test must be joined together.

## Decisions and why
- One definition of what went through each connection (`integrations/links.ts`) serves the agency's page and the Operator's health page, so the two cannot disagree. A new connection is a line there and an entry in `catalog.ts`.
- Many failures count as trouble only when they are at least as many as the successes: a few wrong numbers among many texts are not a broken connection.
- X12 collection leaves a plan's own files (CSV, Excel) alone. Before, it took them out of the queue and they could not be fetched again.
- A check in a fictional agency is simulated and not recorded, so it never looks like a real connection.
- One member's missing consent does not hold up a group. It stands on that member's line, and the visit cannot be completed if that member came.
- In a group, other participants never see who refused recording. Only the host does.
- The AI never signs or sends. A final step runs only from a person's click.
