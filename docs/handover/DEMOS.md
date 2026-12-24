# Demos from the console: putting it on a server

For the person who releases. A visitor books on the public website, an Operator runs the demo from **Console > Demos**.
The rules are `api/src/modules/platform-console/sales/demos.ts`; the website's forms are `website.ts` beside it.

## 1. Settings of the app's server

| Setting | Needed | What it does |
| --- | --- | --- |
| `ZEPTOMAIL_TOKEN`, `ZEPTOMAIL_API_URL`, `MAIL_FROM` | yes | Email is connected. Without them nothing is sent and a visitor cannot get the booking code. |
| `PUBLIC_WEB_URL` | yes | The address in every link of an email. |
| `MAIL_TEST_RECIPIENTS` | keep as it is | Every agency with test data still emails only these. |
| `SALES_EMAIL=on` | only when the server has `ENVIRONMENT` set to something other than `production` | Lets the email of our own sales workspace, and no other, reach real addresses. Without `ENVIRONMENT` it changes nothing. |

The sales workspace holds no members, so its email needs no vendor agreement on record. Texts, claims and every other way
out are as before. `api/test/platform-console/sales-email.db.test.ts` holds this.

## 2. Two-step sign-in

Once the sales workspace exists, the server ignores `OPERATOR_TWO_STEP=off`: every Operator needs a second step.
Nobody is locked out. An Operator who is signed in, or signs in with the password, sees one screen with the setup and
**Continue to the console**. `api/test/platform-console/console-two-step.db.test.ts` walks it.

How the person who releases goes through it, with their own Operator account:

1. Sign in at `/console` and create the sales workspace (section 3, step 1).
2. The console now shows **Set up two-step verification**. Select it and enter the password.
3. Under the picture, copy the key shown after **Can’t scan? Enter this key**. Keep it where the other server secrets are kept, never in the repository.
4. Make the 6-digit code from that key with any authenticator app. From a shell in `api`:
   `node -e "const {createOTP}=require('@better-auth/utils/otp');const {base32}=require('@better-auth/utils/base32');createOTP(new TextDecoder().decode(base32.decode(process.argv[1])),{period:30,digits:6}).totp().then(console.log)" <key without spaces>`
5. Enter the code, select **Turn on**, keep the backup codes with the key, then select **Continue to the console**.

Every later sign-in asks for a code. An Operator who is not a builder does the same with a phone app and needs no help.

## 3. Sales workspace, who gives demos, first hours

1. **Console > Create sales workspace** (the button at the top; needs `sales.settings`). Once per server.
   It makes the demo page with two kinds of visit, and working hours of Monday to Friday, 9 to 5, for whoever made it.
   **Visitors can book from this moment**, so go straight to step 3.
2. Who may run demos: an Operator of role administrator already may. Anybody else needs `sales.work` (run demos) and
   `sales.settings` (set hours) on the **Operators** page. If no Operator can sign in, `OPERATOR_GRANT` in the server's
   settings adds one, once. Each person opens **Console > Demos** once; that gives them their place in the sales workspace,
   and from then on they can be chosen under **Who gives demos**.
3. **Console > Demo hours**: choose **Who gives demos**, each person's hours, the length, the notice and the days off, then save.
   Times are in the time zone of the sales workspace, which the page names. To stop bookings, turn off **Visitors can book**.

## 4. The website

The website's server needs the address of the app (`APP_API`) and `DEMO_TIMES=on` at build (the website's own settings).
Its contact and demo forms post to `/api/public/website/messages`; before the sales workspace exists the answer is 503
and the website's own email still goes.

## 5. Check after the release

Book a time on the website with your own address, see it in **Console > Demos**, move it there, open the link in the
email (it says **Your demo** and with whom), and cancel it.
