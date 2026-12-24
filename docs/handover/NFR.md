# Speed, security, reliability and accessibility: what is open

Work on these rows stopped on 2026-12-24, when the order of the areas changed. The verdict of each row is in the tracker.

## Built, not yet seen on screen or tested as a whole
- Search with word order, nicknames and spelling; favorites; recent searches; split view and preview of lists; bulk changes that go on in the background; undo after deleting.
- Replies, reactions, resolved notes and earlier wording; mentions of teams and roles; who has a record open; lists that refresh by themselves.
- Notifications grouped by record; urgent ones set by the agency; texts to a confirmed number; hourly, daily and weekly digests.
- Planned maintenance, response times and availability against targets, people on call and restore drills (console: System health and Incidents). Targets say "Not confirmed" until an Operator confirms them.

## Next
1. Outage kit for an agency (NFR-160): a file with the current blank forms of each plan and program, open deadlines and a paper log. `blanksOf`, `formSetsFor` and `buildZip` do most of it.
2. "Entered after outage" (NFR-161): worked out from the time of the event, the time of entry and the outages the agency recorded. No tick box.
3. Languages (NFR-180 to 194, 204, 205): one list of critical texts, the reviewer of each translation, the go-live check for Spanish.
4. Appearance and density on the account, not in the browser (`App.tsx`); a page for browsers that are not supported (NFR-206, 208); images that load after the text (NFR-145).
5. The person's own time zone and the time of the device (NFR-140); long work that can be cancelled (NFR-134); one part for empty, error and refused pages (NFR-136).
6. The accessibility walk (`e2e/quality.mjs`) on a new build, then its findings fixed in shared parts. `e2e/member-data.mjs` first needs `identity_method` on the portal invite.
7. Browser journeys at three sizes as one more job in `.github/workflows/checks.yml` (NFR-220).

## Needs somebody outside
Continuous database backups and the copy in a second place (NFR-156, 157), the outside penetration test and an outside accessibility audit.
