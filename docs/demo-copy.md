# A copy of the app with a fictional agency

```
scripts/demo.sh
```

Needs Node 22 or newer and PostgreSQL 15 or newer (its programs installed; the script runs a database of its own). Then open
http://localhost:5183. With no saved copy, the first start fills the agency, which takes over an hour.

**Sign in** with `<name>@harbor.example.test` and the password `Harbor-demo-lamp-2026`. Names: `admin` (also the console),
`supervisor`, `care_manager`, `care_manager2`, `care_manager3`, `intake`, `clinician`, `nurse`, `prescriber`, `billing`, `privacy`,
`safety`, `director`, `grants`, `outreach`, `trainee`, `auditor`.

**What is in it:** Harbor Community Care, with 60 invented members at every stage (new referral to closed case), their consents,
authorizations, eligibility checks, visits, notes, assessments and care plans; appointments for last week and the next two,
with missed and canceled ones; claims drafted, waiting, sent, paid and denied, with the plan's payment files and charges on
hold; messages, tasks, outgoing referrals, partners and opportunities, grievances, incidents, disclosures, supervision and an
outside auditor. Every record is made by the app's own step for it (`api/src/scripts/demo/`), on a clock that walks from about
ten weeks ago to now. Nothing is sent anywhere. Most care plans are approved, a few wait and one was returned.
Members who get messages have member website access (first.last@example.test, the same password).

A filled copy is saved in `DEMO_COPY` (in the project's shared folder, `one-app/copy`, when there is one). The script loads
it in about a minute, always: a change to the filling code or a few days gone by does not start a new fill. Its dates are
those of the day it was filled.
`--fresh` fills it again. `--fill` only fills.
`--tidy` then moves it to an ordinary working day (care plans approved, late work done or moved, claims sent and answered);
it is meant for a freshly filled or restored agency, once.
No run writes to the saved copy unless it has `--save`: that puts this computer's data there as it now stands, moves the copy it
replaces into `replaced-<time>/` beside it, and writes the branch, commit and time into `saved-by`. With no saved copy and no
`--save`, each computer fills its own. `DEMO_DATABASE_URL`, `API_PORT`, `WEB_PORT`, `PG_PORT` and `DEMO_DIR` change where it runs.
Never point it at a live site: it refuses a database that is not on this computer.
