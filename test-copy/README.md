# The test copy

A private copy of the app to look at a branch on a real screen before it goes online. Its own server and its own empty database, filled once with made-up people. It has no key of any outside service: no email, text, AI or eligibility request leaves it. Search engines are told to stay away.

- **Made by** `test-copy/render.yaml`, a Blueprint of its own. The Blueprint of the app that is online is `render.yaml` in the folder above; the two share nothing.
- **Names on Render**: server `supportsync-test`, database `supportsync-test-db`, environment Test.
- **A new version**: it never deploys by itself. Press Manual Deploy on the server.
- **Sign in** as `admin@demo.supportsync.test`. The password is made by Render and stands on the server's Environment page, `SEED_ADMIN_PASSWORD`.
- **As another role**, once signed in: `/test/as/care-manager`, `supervisor`, `clinician`, `biller`, `intake`, `privacy` or `admin`.
- **When the check is over**: delete the server, the database and the Blueprint on Render, and this folder.
