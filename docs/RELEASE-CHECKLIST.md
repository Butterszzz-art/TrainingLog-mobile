# Release checklist: payments go-live + App Store v1.0

**Scope (locked):**
- iOS v1 sells the four App Store subscriptions only.
- Prep Pass, Meet Pass, Founder Lifetime and Founding Coach are sold on iOS too (STORE-6). Each shows only when its App Store product loads and `/api/payments/config` lists it as available.

**Backend:**
- The backend is the Firebase function `api` (project `pocketcoach-280c4`), not Render.
- Plain settings go in the tracked `.env` in traininglog-backend.
- Secrets go in via `firebase functions:secrets:set NAME`, and each secret's name is listed in `PAYMENT_SECRETS` in `.env`.
- Deploy from a clean `origin/main` worktree.
- Full details: traininglog-backend `IAP-SETUP.md`.

Base URL: `https://us-central1-pocketcoach-280c4.cloudfunctions.net/api`

## 1. App Store Connect
- [ ] Business → Agreements: accept the **Paid Apps Agreement**, add the IBAN, and complete the tax forms.
- [ ] Enrol in the **Small Business Program**.
- [ ] Business → **DSA trader status**: choose trader. Use a **PO box or business address**, never a home address; it is shown publicly in the EU.
- [ ] Monetization → Subscriptions: create the group **"Pocket Coach"** with:
  - [ ] `com.pocketcoach.app.pro.monthly`: €9.99
  - [ ] `com.pocketcoach.app.pro.annual`: €79
  - [ ] `com.pocketcoach.app.coach.monthly`: €24
  - [ ] `com.pocketcoach.app.coach.annual`: €199
  - [ ] Rank Coach above Pro in the group.
  - [ ] Add an introductory offer (free trial) to each product, matching the web trial (7 days).
  - [ ] Give each product a display name, a description and a review screenshot of the paywall.
  - [ ] PAY2-10 off-season offer: `com.pocketcoach.app.pro.annual.offseason` in the same group, **same level as Pro annual**, standard price €79 (closest price point), introductory offer **Pay Up Front, 1 year, €59** (closest price point), plus a review screenshot. No free trial on this one. If it's missing, the app quietly sells the normal Pro annual.
- [ ] STORE-6 (optional: if missing, the app hides these offers and sells only the subscriptions above):
  - [ ] In the "Pocket Coach" group: `com.pocketcoach.app.coach.founding.monthly` (Founding Coach), same level as Coach monthly, €16, no free trial.
  - [ ] Subscriptions → **Non-Renewing Subscription** `com.pocketcoach.app.pass.meet` (Meet Pass, €19) and `com.pocketcoach.app.pass.prep` (Prep Pass, €39). They live under Subscriptions → Non-Renewing Subscriptions, not in the In-App Purchases list.
  - [ ] In-App Purchases → **Non-Consumable** `com.pocketcoach.app.lifetime` (Founder Lifetime), €199 price point, matching the web price.
  - [ ] A display name, description and review screenshot for each, and submit them with the app version.
- [ ] Users and Access → Integrations → **In-App Purchase** key: download the `.p8` and note the Key ID and Issuer ID.
- [ ] App Information: note the numeric **Apple ID**.
- [ ] Users and Access → **Sandbox**: create a sandbox tester with a fresh email alias.
- [ ] Once the backend is deployed (section 3): App Information → **App Store Server Notifications**, Version 2. Set both Production and Sandbox to `…/api/api/iap/apple/notifications`.
- [ ] App Review Information:
  - [ ] Paste `docs/APP-REVIEW-NOTES.md`.
  - [ ] Create the demo account (free plan) and fill in its username and password.
  - [ ] Add a contact phone number.
- [ ] App Privacy (nutrition labels): matches `privacy.html` (health and fitness, purchases, contact info; no tracking).

## 2. Stripe
- [ ] Finish account verification as a sole proprietor (KvK, ID, IBAN).
- [ ] Create the EUR Products and Prices, separately in **test** and **live** mode:
  - Pro monthly / annual
  - Coach monthly / annual
  - Founding Coach monthly
  - Prep Pass
  - Meet Pass
  - Founder Lifetime: **€199** (PAY2-10). Archive the old Lifetime price and point `STRIPE_PRICE_LIFETIME` at the new one.
- [ ] Note every `price_…` ID.
- [ ] Coupon `OFFSEASON`: €20 off, duration once, restricted to the Pro annual price (test and live). Put its id in `STRIPE_COUPON_OFFSEASON`.
- [ ] Optional: set up Stripe Tax and then `STRIPE_AUTOMATIC_TAX=true`.
- [ ] Once the backend is deployed (section 3): Developers → Webhooks → add `…/api/api/stripe/webhook` with these events:
  - `checkout.session.completed`
  - `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`
  - `invoice.paid`
  - `invoice.payment_failed`
- [ ] Copy the webhook's signing secret.
- [ ] Billing portal: allow cancel and plan switching between the four subscription prices.

## 3. Backend (traininglog-backend)
- [ ] Set the secrets:
  - [ ] `firebase functions:secrets:set STRIPE_SECRET_KEY`
  - [ ] `firebase functions:secrets:set STRIPE_WEBHOOK_SECRET`
  - [ ] `firebase functions:secrets:set APPLE_IAP_PRIVATE_KEY` (the `.p8` contents)
- [ ] Add to `.env`:
  ```
  PAYMENT_SECRETS=STRIPE_SECRET_KEY,STRIPE_WEBHOOK_SECRET,APPLE_IAP_PRIVATE_KEY
  APPLE_APP_ID=<numeric Apple ID>
  APPLE_BUNDLE_ID=org.pocketcoachcoms.app
  APPLE_IAP_KEY_ID=<key id>
  APPLE_IAP_ISSUER_ID=<issuer id>
  STRIPE_PRICE_PRO_MONTHLY=price_…
  STRIPE_PRICE_PRO_ANNUAL=price_…
  STRIPE_PRICE_COACH_MONTHLY=price_…
  STRIPE_PRICE_COACH_ANNUAL=price_…
  STRIPE_PRICE_FOUNDING_COACH_MONTHLY=price_…
  STRIPE_PRICE_PREP_PASS=price_…
  STRIPE_PRICE_MEET_PASS=price_…
  STRIPE_PRICE_LIFETIME=price_…
  STRIPE_AUTOMATIC_TAX=false
  PUBLIC_APP_URL=https://pocketcoachcoms.org
  ```
- [ ] Deploy from a clean `origin/main` worktree with `$env:FUNCTIONS_DISCOVERY_TIMEOUT=60`.
- [ ] Check the function log for these startup lines:
  - `[Stripe] TEST mode.` (or LIVE)
  - no `[Apple IAP] … OFF` line
- [ ] Check `GET …/api/iap/apple/status` → `enabled: true`.
- [ ] Check `GET …/api/payments/config` → the products you priced show `available: true`, with a price.
- [ ] Run `node scripts/apple-test-notification.js`, then confirm `SUCCESS` and the log line `TEST notification received`.

## 4. App (TrainingLog-mobile)
- [ ] Fill in `<KVK_NUMBER>` and `<BUSINESS_ADDRESS>` in `terms.html` and `privacy.html`. They appear in the source as `&lt;KVK_NUMBER&gt;` and `&lt;BUSINESS_ADDRESS&gt;`.
- [ ] In `codemagic.yaml`, set `APP_STORE_APPLE_ID` to the numeric Apple ID, so build numbers continue from the latest TestFlight build.
- [ ] The marketing version is `APP_VERSION` in `codemagic.yaml` (1.0.0).
- [ ] Keep `submit_to_app_store: false` until the TestFlight script below passes.

## 5. TestFlight sandbox test script
Run this on a TestFlight build, signed in with the **sandbox tester** (Settings → App Store → Sandbox Account). Sandbox renewals run every few minutes: a monthly plan renews about every 5 minutes, up to 12 times.

- [ ] **Buy Pro monthly.**
  - [ ] The paywall shows App Store prices, the trial, the renewal statement and the Terms/Privacy links.
  - [ ] After buying, the app shows Pro.
  - [ ] Firestore `users/{uid}` has `subSource: apple`, `userPlan: pro` and `appleEnvironment: Sandbox`.
- [ ] **Verify Pro.** An AI feature works and the 4-week history limit is gone.
- [ ] **Upgrade to Coach annual** from the paywall.
  - [ ] Coach shows straight away (an upgrade is immediate).
  - [ ] `appleNotifications` shows `DID_CHANGE_RENEWAL_PREF` (`UPGRADE`) as `granted`.
- [ ] **Restore on reinstall.**
  - [ ] Delete the app, reinstall it from TestFlight and sign in to the same account.
  - [ ] All → Settings → Account → Restore purchases → toast "Your purchases have been restored."
- [ ] **Restore from another account.** Sign in to a different Pocket Coach account and tap Restore. Expect the account-mismatch message; no plan is granted.
- [ ] **Cancel.**
  - [ ] Cancel in Settings → App Store → Sandbox Account → Manage → Subscriptions.
  - [ ] A `DID_CHANGE_RENEWAL_STATUS` notification arrives (`appleAutoRenew: false`).
- [ ] **Downgrade after expiry.** After the period ends, `EXPIRED` arrives, the user is back on Free, and the app shows it when brought to the foreground.
- [ ] **Web side** (Stripe test mode):
  - [ ] Checkout Pro → webhook → `users/{uid}` shows Pro.
  - [ ] Cancel in the portal → `customer.subscription.deleted` → Free at period end.
  - [ ] Buy a Prep Pass → `entitlements/pass_<session>` covers 16 weeks.
- [ ] **Passes and Lifetime (STORE-6).**
  - [ ] Buy Meet Pass → Pro until today + 8 weeks. Buy it again → 8 more weeks. Settings shows "Pro (Meet Pass) until …".
  - [ ] Delete and reinstall, then Restore → the same end date (no extra time).
  - [ ] Buy Lifetime (another tester) → Pro, no expiry, Settings shows "Pro (Lifetime)". Restore on a fresh install works.
  - [ ] Founding Coach shows in place of Coach monthly. Set `offerCounters/founding-coach.count` to 50 → it disappears and regular Coach monthly comes back (config is cached for up to a minute).
- [ ] **Cross-rail.** A user with an active Stripe Coach subscription who lets an Apple subscription expire stays on Coach.
- [ ] Then flip `submit_to_app_store: true`, or submit from App Store Connect.
