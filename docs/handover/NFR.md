# Speed, security, reliability and accessibility: what is open

Work on these rows stopped on 2026-12-24, when the order of the areas changed. The verdict of each row is in the tracker.

## Built, not yet seen on screen or tested as a whole
- Planned maintenance, response times and availability against targets, people on call and restore drills (console: System health and Incidents). Targets say "Not confirmed" until an Operator confirms them.

## Measured on December 24, 2026
- 2,490 questions in an agency with 4,000 members, 48,000 notes and 40,000 appointments (`api/test/speed/reads.db.test.ts`, on a developer's machine): half within 15 ms, 95% within 58 ms, 99% within 187 ms.
- First page on a 10 Mbit/s line with 40 ms delay: main content after 1.9 seconds (2.4 before). From page to page: 0.04 to 0.24 seconds. On the real server neither is measured yet; console, System health, shows the response times there.
- A server that is told to stop answered every request for 6 more seconds, then ended. The switch by health check (`server/release.py release`) and `server/release.py back` have not run against the host yet: watch them at the next release.

## Next
1. Outage kit for an agency (NFR-160): a file with the current blank forms of each plan and program, open deadlines and a paper log. `blanksOf`, `formSetsFor` and `buildZip` do most of it.
2. "Entered after outage" (NFR-161): worked out from the time of the event, the time of entry and the outages the agency recorded. No tick box.
3. Languages (NFR-180 to 194, 204, 205): one list of critical texts, the reviewer of each translation, the go-live check for Spanish.
4. Appearance and density on the account, not in the browser (`App.tsx`); a page for browsers that are not supported (NFR-206, 208); images that load after the text (NFR-145).
5. The accessibility walk (`e2e/quality.mjs`) on a new build, then its findings fixed in shared parts. `e2e/member-data.mjs` first needs `identity_method` on the portal invite.
6. Browser journeys at three sizes as one more job in `.github/workflows/checks.yml` (NFR-220).

## Needs somebody outside
Continuous database backups and the copy in a second place (NFR-156, 157), the outside penetration test and an outside accessibility audit.
