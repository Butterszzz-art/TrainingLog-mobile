# Startup performance baseline

Tracks startup cost across the PERF-1 → PERF-5 work. Add a column per step;
don't overwrite earlier numbers.

## How to read the timings

1. In the app (or Safari Web Inspector attached to the iPhone), run
   `localStorage.setItem('pcPerfDebug', '1')` and relaunch.
2. Each mark prints to the console as `[perf] name: Xms` (ms since navigation
   start), and Settings shows a **Startup timings** card with all of them.
3. Take the median of 5 cold launches (kill the app between runs). Do it
   once logged out and once logged in.

| Mark | Set where | Meaning |
| --- | --- | --- |
| `shell-painted` | inline script after the opening screen markup (index.html) | first frame of the opening screen / app shell |
| `app-main-end` | last line of `js/app-main.js` | main app script finished running |
| `auth-restored` | startup `DOMContentLoaded` in `js/app-main.js` | saved user restored (logged-in launches only) |
| `home-rendered` | end of startup `DOMContentLoaded`, before `_markAppReady()` | Home tab rendered: first interactive |
| `first-contentful-paint (browser)` | Paint Timing API | browser's own FCP, where reported |
| `DOMContentLoaded (browser)`, `load (browser)` | Navigation Timing API | for comparison |

To set `pcPerfDebug` back: `localStorage.removeItem('pcPerfDebug')`.

## Static size

| | Before PERF-1 (`main` @ 89c548c) | After PERF-1 |
| --- | --- | --- |
| `index.html` | 1,099,460 B | 279,464 B |
| Largest inline `<script>` | 786,387 B | 2,539 B (Chart.js theme) |
| Inline `<script>` blocks | 12 | 9 (8 kept + the timing bootstrap) |
| `<script src>` tags | 185 | 190 (+4 moved blocks, +`js/perf-timings.js`) |
| Stylesheets | 59 | 59 |
| JS executed at startup | unchanged: same code, now in `js/app-main.js`, `js/app-inline-2…4.js` | |

PERF-1 moves code without changing what runs, so startup time should be
about the same. What it buys: index.html is small enough to parse quickly,
the main script is a separately cacheable file, and PERF-2 can `defer` it.

## Timings (median of 5 cold launches, ms since navigation start)

Before PERF-1 there were no marks, so only the browser timings exist for the
baseline column.

| Metric | Device | Before PERF-1 | After PERF-1 |
| --- | --- | --- | --- |
| first-contentful-paint, logged out | iPhone | _todo_ | _todo_ |
| DOMContentLoaded, logged out | iPhone | _todo_ | _todo_ |
| `shell-painted`, logged out | iPhone | n/a | _todo_ |
| `app-main-end`, logged out | iPhone | n/a | _todo_ |
| `home-rendered`, logged out | iPhone | n/a | _todo_ |
| first-contentful-paint, logged in | iPhone | _todo_ | _todo_ |
| `auth-restored`, logged in | iPhone | n/a | _todo_ |
| `home-rendered`, logged in | iPhone | n/a | _todo_ |
