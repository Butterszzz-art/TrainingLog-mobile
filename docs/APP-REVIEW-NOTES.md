# App Review notes (draft)

Paste the block below into App Store Connect → the version → **App Review Information → Notes**. Fill in the two placeholders first. The demo account should be a **Free** account, so the reviewer can test the subscription flow with their sandbox Apple ID.

---

```
Thank you for reviewing Pocket Coach, a strength-training log with optional AI coaching.

DEMO ACCOUNT
Username: <DEMO_USERNAME>
Password: <DEMO_PASSWORD>
The account is on the free plan, so the subscription paywall and purchase flow can be tested with a sandbox Apple ID.

NAVIGATION
The bottom bar has Home, Train, + (log), Body and All. Settings is under All.

WHERE TO FIND THINGS
- Subscriptions (paywall): All → Settings → Account → "Pocket Coach" (the plan row). Any locked Pro feature also opens it ("Unlock with Pro").
  It shows the plan, billing period, App Store price, any free trial, the auto-renewal statement, and links to the Terms of Use and Privacy Policy.
- Restore Purchases: on the paywall (below the plans), and at All → Settings → Account → "Restore purchases".
- Manage or cancel a subscription: All → Settings → Account → "Pocket Coach" opens Apple's subscription management for subscribers.
- AI data-sharing consent: a consent sheet ("Share your data with our AI providers?") appears before any data is sent to our AI provider (Anthropic). On a new account it appears the first time an AI feature runs, e.g. the daily coach brief on Home. The choice can be changed at All → Settings → Account → "Allow AI features".
- Account deletion: All → Settings → Account → "Delete account" (at the bottom). It deletes the account and its data immediately.
- Report and block (user-generated content): All → Community. Tap any user's avatar to open their profile card, which has "Report profile" and "Block". Group posts and groups have a ••• menu with Report. Reports are reviewed within 24 hours.
- Terms of Use and Privacy Policy: All → Settings → Account → Privacy, and on the paywall.

PAYMENTS
Subscriptions are offered via In-App Purchase only. No external payment links exist in the iOS app. The iOS app sells four auto-renewable subscriptions in one group: Pro and Coach, each monthly or annual. A fifth, Pro annual off-season (com.pocketcoach.app.pro.annual.offseason), is offered from a Home card only to eligible users; its introductory offer makes the first year cheaper, then it renews at the Pro annual price. Founder Lifetime (com.pocketcoach.app.lifetime) is a one-time non-consumable that unlocks Pro permanently, limited to 100; it is hidden while the user has an active subscription or once sold out. Founding Coach (com.pocketcoach.app.coach.founding.monthly) is Coach monthly at a lower price for the first 50 coaches, at the same level as Coach monthly and with no free trial; the paywall shows it in place of Coach monthly while it is on sale. Meet Pass (com.pocketcoach.app.pass.meet) and Prep Pass (com.pocketcoach.app.pass.prep) are non-renewing subscriptions that give Pro for 8 and 16 weeks; our server records the end date, so they work on every device the user signs in to.

PERMISSIONS
- Camera: scanning food barcodes, posing check-in photos, profile photos and workout story photos.
- Microphone and Speech Recognition: only when the user taps the mic to log food by voice.
- Photo Library: choosing a profile photo or story background; saving a workout story image (add-only).
- Apple Health (HealthKit): reads steps, sleep, resting heart rate, HRV, weight, workouts and food to fill in the training log and recovery; writes lifting workouts and bodyweight. Optional; connect in All → Settings → Calendar & devices.
- Notifications: rest timer, reminders and coach messages; permission is asked when the user turns on notifications or a reminder.
Health data is never used for advertising and never sold.

NOT MEDICAL ADVICE
The app is a fitness log and education tool, not a medical device. This is stated in the Terms (section 1).
```

---

### Before submitting, check that these paths still match the build
- `src/js/settings-hero.js` sets the Settings tiles: Profile, Training, Targets, Reminders, Calendar & devices, Account.
- `src/html/settings.html` holds the Account page: plan row `#stPlanRow`, `#subRestoreBtn`, `#aiConsentToggle`, `#deleteAccountBtn`.
- `src/js/profiles.js` provides the profile card with "Report profile" and Block.
- The permission strings above are copied from the `ios_native` script in `codemagic.yaml`.
