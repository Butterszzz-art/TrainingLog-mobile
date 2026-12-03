# App Store listing (v1.0)

Copy these into App Store Connect. Limits are Apple's, in characters. Current lengths: subtitle 26, promotional text 119, keywords 95, description 2863.

## App Information
| Field | Value |
|---|---|
| Name | PocketCoach: My Gym Logbook |
| Subtitle (≤30) | Gym log, macros & AI coach |
| Primary category | Health & Fitness |
| Secondary category | Sports |
| Content rights | **Yes**, it shows third-party content (food data from USDA FoodData Central and Open Food Facts, under its Open Database License), and you have the rights to use it |
| Age rating | Answer the questionnaire (user-generated content: **yes**, unrestricted web access: no, medical info: no). Then set the age to **16+** to match the Terms (section "Children"). |

## Version page
**Promotional text (≤170)**
```
Your training, food and recovery in one log, with an AI coach that reads it before it answers. Try Pro free for 7 days.
```

**Keywords (≤100, no spaces, no words already in the name or subtitle)**
```
workout,tracker,lifting,strength,weightlifting,bodybuilding,program,planner,calorie,protein,1rm
```

**Description (≤4000)**
```
Pocket Coach is a training log built for lifters. Log a session in seconds, see what to train today, hit your macros and watch your lifts climb, all in one app.

KNOW WHAT TO TRAIN TODAY
• Follow a program and Home tells you today's session, built from your schedule and recovery.
• Start a session with last time's weights and reps already filled in, plus your next target.
• Warm-up sets, a rest timer and a Lock Screen / Dynamic Island timer while you train.
• Turn any workout into a routine, or your history into a program.

AN AI COACH THAT READS YOUR LOG (Pro)
• Ask anything: "Is my bench stalling?", "How should I change my split?"
• The coach checks your workouts, bodyweight, food and sleep before it answers, and shows the chart it used.
• A short daily brief on Home with what matters today.
• The app asks before any data is shared with the AI, and you can turn it off at any time.

NUTRITION
• Search foods, scan barcodes or quick-add calories and macros.
• Log by voice, by description or from a photo of your meal (Pro).
• Daily targets, meal sections, repeat foods and a week that adds up for you.

PROGRESS AND BODY
• Estimated 1RM, volume and PRs for every exercise.
• Bodyweight trend, food, sleep and cardio on one screen, with takeaways.
• Optional Apple Health sync for steps, sleep, heart rate, weight and workouts.

COMMUNITY AND COACHING
• Groups, a feed, leaderboards and friends to train with.
• Work with a coach: share exactly what you choose, get programs, macro plans and comments on check-ins.
• Coaches: the Coach plan adds a dashboard to manage clients, programs and check-ins, with Pro included for up to 10 of your clients.

FREE AND PRO
Pocket Coach is free to use with 1 custom program and 4 weeks of history. Pro unlocks the AI coach, unlimited programs and full history, and AI food logging. Coach adds the coaching dashboard, Pro for up to 10 clients and 400 AI credits a month. Meet Pass and Prep Pass give you Pro for 8 or 16 weeks for a single payment. Founder Lifetime is a one-time purchase that unlocks Pro for good, limited to 100.

SUBSCRIPTIONS
Pro and Coach are auto-renewable subscriptions, billed monthly or yearly. Meet Pass, Prep Pass and Founder Lifetime are one-time purchases and do not renew. Payment is charged to your Apple ID at confirmation of purchase. A subscription renews automatically unless it is cancelled at least 24 hours before the end of the current period; your account is charged for renewal within 24 hours before the end of the period. You can manage and cancel subscriptions in your App Store account settings after purchase. Any unused part of a free trial is forfeited when you buy a subscription.

Terms of Use: https://pocketcoachcoms.org/terms.html
Privacy Policy: https://pocketcoachcoms.org/privacy.html

Pocket Coach is a training log and education tool, not medical advice.
```

| Field | Value |
|---|---|
| Support URL | https://pocketcoachcoms.org/support |
| Marketing URL | https://pocketcoachcoms.org/ |
| Privacy Policy URL | https://pocketcoachcoms.org/privacy.html |
| Copyright | 2026 Arman Bahali |
| License agreement | Apple's standard EULA, plus our Terms linked in the description |
| Version | 1.0.0 |

## Screenshots (`docs/store/`)
- **iPhone** ("iPhone with Dynamic Island", 1206 × 2622): `docs/store/iphone-6.3/01…06.png`, in that order. This is the size App Store Connect asks for now; Apple scales it for other iPhones. `docs/store/iphone/` has the same set at 1290 × 2796, in case the 6.9" slot comes back.
- **iPad 13"** (2064 × 2752): `docs/store/ipad/01…06.png`.
- **Review screenshots** (1290 × 2796): `docs/store/review/paywall-monthly.png` for both monthly products, `paywall-annual.png` for both annual products and the off-season product, `paywall-founding-coach.png` for Founding Coach, `paywall-passes.png` for Meet Pass and Prep Pass, `paywall-lifetime.png` for Founder Lifetime.

The data is a seeded demo user ("Sam", 8 weeks of Upper/Lower). The coach answer in `02-coach` is a scripted example of the coach's real format (tools it checked, answer, chart), not a live model reply. To re-shoot after UI changes, the capture scripts set the clock, seed the history through the app's own importer and food log, and frame each shot at App Store size.

## App Privacy (nutrition labels)
Tracking: **No** (no data used to track across apps or websites, no ad SDKs).

Data collected, all **linked to the user**, none used for tracking:

| Data type | Purposes |
|---|---|
| Contact Info → Email Address | App Functionality |
| Contact Info → Name (display name) | App Functionality |
| Health & Fitness → Health (Apple Health data, sleep, heart rate, body measurements) | App Functionality |
| Health & Fitness → Fitness (workouts, food log, cardio) | App Functionality |
| User Content → Photos or Videos (profile photo, progress photos shared with a coach) | App Functionality |
| User Content → Other User Content (posts, groups, shared programs, reports) | App Functionality |
| Identifiers → User ID | App Functionality |
| Purchases → Purchase History | App Functionality |

Not collected: location, contacts, browsing history, search history linked to you (food searches go to our server unlinked), audio (speech is turned into text on the device), diagnostics, advertising data, financial info (Apple and Stripe handle payment details).
