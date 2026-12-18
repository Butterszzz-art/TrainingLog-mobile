# App Store submission checklist

Target: **EU first** (plus the rest of the world), **iPhone and iPad**.
What's done in code, and what still has to happen outside it. Work top to bottom.

## Rejection of 1.0 (32), December 18, 2026: what to fix

- **2.1(a) Sign in with Apple showed an error.** The Apple provider isn't set up
  in Firebase (Firebase answers `OPERATION_NOT_ALLOWED: identity provider
  configuration is not found`). Firebase Console → Authentication → Sign-in
  method → Add new provider → **Apple** → Enable → Save. Also check that the App ID
  `org.pocketcoachcoms.app` has **Sign in with Apple** ticked at
  developer.apple.com. Then test on a TestFlight build before resubmitting.
- **3.1.1 Promo codes unlock Pro.** Fixed in code: the iPhone/iPad app no
  longer shows the coach-code field (Settings › Account, onboarding's "Have a
  coach?"), the "get Pro from your coach" wording or the referral free-months
  badge. Clients enter coach codes on the website or Android. Pro they already
  have from a coach keeps working on iOS.
- **2.1(b) IAP products not submitted.** In App Store Connect, finish the four
  subscriptions (step 7 below, each with a review screenshot), then attach them
  to the new version under **In-App Purchases and Subscriptions** before
  submitting. Upload a new build too: Apple asks for a new binary.

## Done in code

### App (this repo, branch `feat/app-store-readiness`)
- **Payments (Guideline 3.1.1):** on iPhone/iPad, subscriptions are sold through
  **Apple In-App Purchase** in every country (`src/js/payments.js`, using
  `@capgo/native-purchases`). Prices come from the App Store in the user's
  currency (EUR in the EU). The iOS app never mentions or links to the website
  checkout. Web and Android keep Stripe.
- **Restore Purchases** in the upgrade sheet, the checkout sheet and
  Progress → Tools → Subscription. **Manage Subscription** opens Apple's
  subscription settings (or explains where a web subscription is managed).
- **Subscription disclosure (3.1.2):** before buying, the sheet shows the
  price, period, free trial, Apple's auto-renewal wording, and Terms/Privacy links.
- **Terms of Use** (`terms.html`) and **Privacy Policy** (`privacy.html`) cover
  App Store and Stripe purchases, AI, user content and GDPR rights.
- **AI consent (5.1.2(i)):** asked before any data goes to Anthropic.
- **Blocking and reporting (1.2)** on every profile card.
- **Account deletion (5.1.1(v))** in Settings, with the required warning that
  it doesn't cancel an App Store subscription.
- **App icon and splash:** the sign-in logo's plate art, 1024×1024,
  full-bleed (`assets/`).
- **iPad:** layouts checked at iPad portrait and landscape sizes.
- **CI (`codemagic.yaml`):** Capacitor 8, icon/splash generation, export
  compliance flag, and an `ios-app-store` workflow that uploads to TestFlight.

### Backend (`traininglog-backend`, branch `feat/moderation-blocks`)
- **Apple IAP** (`src/routes/appleIap.js`): receipt verification against
  Apple's root certificate, sandbox + production (App Review uses sandbox),
  per-account purchase tokens, renewals/refunds via server notifications.
- **CORS** now allows the iOS and Android apps (it blocked every app request before).
- Blocking, moderator emails for reports and blocks, and a word filter for
  usernames, names and bios.

## You need to do (can't be done from code)

### Legal
1. **Apple Developer Program** membership ($99/yr).
2. Add your **legal name and postal address** to `terms.html` and
   `privacy.html` (EU consumer law requires it for paid services).
3. ~~Governing law~~ done: the Netherlands (`terms.html` §11), with the Dutch
   Autoriteit Persoonsgegevens as the privacy authority (`privacy.html` §7).
4. Have someone qualified review the Terms and Privacy Policy.
5. **EU trader status (Digital Services Act):** App Store Connect asks whether
   you're a trader. Selling subscriptions makes you one, and Apple then shows
   your address, phone and email on your EU product page. **The app can't be
   listed in the EU until this is done.**

### App Store Connect — payments
6. Business → sign the **Paid Apps agreement** and add bank and tax details.
   Apply for the **App Store Small Business Program** (15% commission).
7. Create one subscription group ("Pocket Coach") with **exactly these four
   auto-renewable products**:
   - `com.pocketcoach.app.pro.monthly`, `com.pocketcoach.app.pro.annual`
   - `com.pocketcoach.app.coach.monthly`, `com.pocketcoach.app.coach.annual`

   Rank Coach above Pro. Set prices per country (Apple suggests EUR prices from
   your base price). Add a **1-week free trial introductory offer** to each if
   you want to keep the 7-day trial. Each product needs a display name,
   description and a review screenshot of the paywall.
8. App Information → **App Store Server Notifications**, Version 2, both
   Production and Sandbox:
   `https://us-central1-pocketcoach-280c4.cloudfunctions.net/api/api/iap/apple/notifications`
9. Users and Access → Sandbox → create a **sandbox tester**.

### Backend deploy
10. In the backend `.env`: `APPLE_IAP_ENABLED=true` and `APPLE_APP_ID=` (the numeric
    Apple ID from App Store Connect → App Information).
11. Deploy (use `$env:FUNCTIONS_DISCOVERY_TIMEOUT=60` in PowerShell if the deploy
    times out), then merge the backend pull request. Groups, the Feed and the
    exercise leaderboard need the new Firestore indexes and rules too:
    `firebase deploy --only functions,firestore`. Then fill the exercise
    leaderboard from existing workouts once:
    `node scripts/backfill-exercise-bests.js`.

### App Store Connect — listing
12. Create the app record: bundle ID `org.pocketcoachcoms.app`, name "Pocket Coach".
13. **Availability:** all countries (or EU + chosen others).
14. **Privacy Policy URL:** your live `privacy.html`. Add a **Terms of Use (EULA)**
    link in the description or as a custom EULA (required for subscriptions).
15. **App Privacy form:** Contact Info (email), Health & Fitness, User Content
    (photos, posts), Identifiers (user ID), Purchases — all linked to the user,
    none used for tracking.
16. **Age rating:** answer "yes" to user-generated content.
17. **Screenshots:** 6.9" iPhone **and** 13" iPad (required because the app runs
    on iPad).
18. **Localization:** English is fine for the EU. Local languages are optional.
19. **Review notes:** a demo account with a verified email; say that
    subscriptions use In-App Purchase, and that users can report or block
    anyone from their profile card (tap an avatar). **Submit the four
    subscriptions together with the first app version.**

### Build and test
20. Codemagic: add an App Store Connect API key named **`Pocket Coach ASC key`**,
    then run the **iOS (App Store)** workflow.
21. On a real iPhone **and** iPad via TestFlight, signed in with the sandbox tester:
    sign-up, AI consent, buying Pro, Restore Purchases, Manage Subscription,
    block/report (check the moderation email), a group post and a group report, a Feed post seen by a friend, sharing a program with a friend, account deletion, camera/photo
    prompts.

### Live Activity (workout + rest timer on the Lock Screen)
22. Apple Developer → Identifiers: register the App ID **`org.pocketcoachcoms.app.LiveActivity`**
    (no capabilities needed).
23. Codemagic → Team settings → Code signing identities → iOS provisioning profiles:
    fetch an **App Store** profile for `org.pocketcoachcoms.app.LiveActivity` from the Developer
    Portal, the same way as the app's own profile. Codemagic picks up profiles whose bundle ID
    starts with `org.pocketcoachcoms.app`, so no YAML change is needed.
24. TestFlight check on an iPhone with iOS 16.2+: start a workout, log a set, start a rest,
    lock the phone. The Lock Screen shows the exercise, sets and the rest countdown; the
    Dynamic Island shows it on iPhone 14 Pro and later. "Rest over" appears when it runs out,
    and ending the workout removes it.

### Home Screen "Today" widget (program day + macros)
The widget lives in the same extension as the Live Activity and reads what the app
writes into a shared App Group, so both App IDs need that group.
24a. Apple Developer → Identifiers → **App Groups** → +: register **`group.org.pocketcoachcoms.app`**.
24b. Identifiers → `org.pocketcoachcoms.app` **and** `org.pocketcoachcoms.app.LiveActivity`:
     tick **App Groups**, Configure → select `group.org.pocketcoachcoms.app`, Save.
     Then fetch both App Store provisioning profiles again in Codemagic (the old ones
     don't include the group, and signing fails with "doesn't include the
     com.apple.security.application-groups entitlement").
24c. TestFlight check: long-press the Home Screen → + → Pocket Coach → **Today** (medium).
     It shows calories left in the ring, the program week and day, and protein /
     carbs / fat left. Log food or finish the day's workout in the app, go home: the
     widget updates. After midnight it moves to the next day's session with nothing eaten.

### Push notifications (iPhone/iPad)
25. Apple Developer → Identifiers → `org.pocketcoachcoms.app`: tick **Push Notifications**, Save.
    Then fetch the App Store provisioning profile again in Codemagic.
26. Apple Developer → **Keys** → +: tick **Apple Push Notifications service (APNs)**,
    download the `.p8` (only once!) and note the Key ID. Backend steps are in
    `traininglog-backend/PUSH-SETUP.md` (set the `APNS_KEY` secret before deploying).
27. TestFlight check: open the bell → allow notifications, then have a friend send
    you a friend request with the app closed. Tapping the banner opens the inbox.

### Apple Health (HealthKit)
28. Apple Developer → Identifiers → `org.pocketcoachcoms.app`: tick **HealthKit** (no
    clinical records), Save, then fetch the provisioning profile again in Codemagic.
29. App Privacy form: add **Health & Fitness → Health** and **Fitness** (linked to the
    user, not used for tracking). The privacy policy already covers Apple Health.
30. Review notes: say that Apple Health is optional and lives in Settings → Devices
    (and the Macros screen for food), and that health data is never used for ads.
31. TestFlight check: Settings → Devices → Connect Apple Health, allow everything.
    The step ring, Sleep tab, recovery and weigh-ins should fill in; finish a workout
    of 5+ minutes and check it shows in the Health app under Workouts.

### Sign in with Apple
32. Apple Developer → Identifiers → `org.pocketcoachcoms.app`: tick **Sign In with Apple**
    (Configure → *Enable as a primary App ID*), Save, then fetch the provisioning
    profile again in Codemagic.
33. Firebase console → Authentication → Sign-in method → **Add new provider → Apple** →
    Enable. For the native iPhone sign-in nothing else is needed.
34. So account deletion can revoke Apple sign-in (Apple requires it), fill in Firebase's
    Apple provider **OAuth code flow** section:
    - a **Services ID** (Apple Developer → Identifiers → + → Services IDs, e.g.
      `org.pocketcoachcoms.app.signin`), with Sign In with Apple enabled;
    - Team ID `WD37WHSYG7`;
    - a **Key** with Sign In with Apple ticked (Apple Developer → Keys → +): its Key ID
      and the `.p8` contents.
35. TestFlight check: log out → Continue with Apple → pick a username → onboarding.
    Log out, Continue with Apple again → straight in. Delete the account → in iPhone
    Settings → Apple Account → Sign in with Apple, Pocket Coach should be gone.

### Worth fixing before or soon after launch
- **Reports:** the Terms promise action within 24 hours. Watch the moderation inbox.
- **`pricing.html`** doesn't match the app's plans (hidden in the native app).
