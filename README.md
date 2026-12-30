# TMS Rider Web App — E2E Tests

Playwright + TypeScript end-to-end tests for the TrackMyShuttle **Rider Web App**, plus a
**driver dispatch-lifecycle** suite that drives the Driver API and validates the rider
tracking screen in real time.

## Quick Start

```bash
npm install
npx playwright install --with-deps chromium

# Run the full desktop suite on staging
./run-tests -e staging -u all --bc

# Smoke tests only
./run-tests -e staging --tag @smoke --bc

# Generate the custom dashboard report
npm run report:dashboard
```

## Environments

| Env | Ride creation | What runs there |
|---|---|---|
| **staging** | ✅ allowed | Everything — full regression, incl. `@creates-ride` specs |
| **preproduction** | ⛔ blocked* | `@ui-only` + `@prod` (ride-free), plus the driver dispatch-lifecycle suite |
| **production** | ⛔ blocked* | Same ride-free set as preproduction + one create-and-cancel smoke + dispatch lifecycle |

\* Preproduction and production **share one database**, so bulk ride creation is disabled
(`canCreateRides: false`). Only two deliberate, self-cleaning exceptions run there: the single
create-and-cancel smoke (`allowCancelSmoke`) and the dispatch-lifecycle suite (`allowDispatchLifecycle`),
each of which drives every ride it creates to a terminal state.

## Test Structure

```
tests/on-demand/asap-only/
│  # UI-only / safe (no real rides) ──────────────────────────
├── asap-location.spec.ts            @ui-only @safe
├── asap-location-advanced.spec.ts   @ui-only @safe
├── asap-form.spec.ts                @ui-only @safe   (incl. Flight/Room fields)
├── asap-validation.spec.ts          @ui-only @safe
├── asap-api-payload.spec.ts         @payload @safe   (mocked POST — no real ride)
│  # Creates real rides (staging only) ────────────────────────
├── asap-confirmation.spec.ts        @creates-ride
├── asap-cancellation.spec.ts        @creates-ride    (+ @prod create-and-cancel smoke)
├── asap-feedback.spec.ts            @creates-ride
├── asap-e2e.spec.ts                 @creates-ride
│  # Driver API — dispatch lifecycle (preprod + production) ───
└── asap-dispatch-lifecycle.spec.ts  @dispatch-lifecycle

tests/pick-me/                       # Fixed Route Pick Me (AUTOFR org, staging), kept apart from ASAP / Future Booking
├── pick-me-entry-form.spec.ts       @ui-only @safe   (mocked Pick Me API)
├── pick-me-status.spec.ts           @ui-only @safe
├── pick-me-link-cancel-end.spec.ts  @ui-only @safe
├── pick-me-rider-api.spec.ts        @creates-ride    (rider API, real requests, each cancelled)
├── pick-me-driver-api.spec.ts       @creates-ride    (driver API, drivers 3656 / 3657)
├── pick-me-trip-api.spec.ts         @creates-ride
└── pick-me-e2e.spec.ts              @creates-ride
```

**≈169 tests** collected on the desktop projects (varies per environment as gated tests skip).

## Driver Dispatch Lifecycle

`asap-dispatch-lifecycle.spec.ts` exercises the **driver side** of an ASAP ride end-to-end
against the TMS **Driver API** (`utils/api/driver-client.ts`), correlating each step back to
the rider's tracking screen:

| # | Scenario |
|---|---|
| DISPATCH_001 | create → assign driver → **complete** |
| DISPATCH_002 | create → assign driver → **cancel** |
| DISPATCH_003 | driver assignment updates the rider tracking UI **in real time** |
| DISPATCH_004 | full journey: submitted → assigned → **start** → complete (UI at each screen) |
| DISPATCH_005 | full journey with **granular pick-up** → drop-off → complete |

Gated by `canRunDispatchLifecycle()` (enabled on preproduction; opt-in on production). Uses two
dedicated test drivers and self-cleans every dispatch, so nothing is left active on the shared DB.

## Run Commands

```bash
# By environment
./run-tests -e staging -f asap --bc
./run-tests -e staging -f pick-me --bc                # Fixed Route Pick Me (tests/pick-me/)
./run-tests -e preproduction --tag "@ui-only|@prod" --bc
./run-tests -e production --tag @safe --bc            # production: ride-free only

# By tag
./run-tests -e staging --tag @smoke --bc
./run-tests -e staging --tag @regression --bc
./run-tests -e preproduction --tag @dispatch-lifecycle --bc

# By spec file
./run-tests -e staging -f asap-location --bc
./run-tests -e staging -f asap-cancellation --bc

# Devices
./run-tests -e staging -f asap --bc                   # Desktop Chrome (default)
./run-tests -e staging -f asap --bm                   # Mobile Chrome (Pixel 7)
./run-tests -e staging -f asap --bs                   # Mobile Safari (iPhone 14)
./run-tests -e staging -f asap --ba                   # All devices

# Options
./run-tests -e staging -f asap --bc --headed          # Visible browser
./run-tests -e staging -f asap --bc --workers 1       # Sequential
./run-tests -e staging -f asap --bc --debug           # Playwright Inspector
```

## Tags

| Tag | Description | ~Count (desktop) |
|---|---|---|
| `@smoke` | Critical happy paths | 16 |
| `@sanity` | Post-deploy checks | 9 |
| `@regression` | Full coverage | 163 |
| `@safe` | No ride creation — safe for production | 94 |
| `@ui-only` | UI verification only | 77 |
| `@creates-ride` | Creates real rides (staging) | 69 |
| `@payload` | API payload verification (mocked) | 12 |
| `@prod` | Curated ride-free set + cancel smoke run on the production cron | 4 |
| `@dispatch-lifecycle` | Driver-API dispatch lifecycle (preprod + prod) | 5 |

## Projects

| Project | Device | Purpose |
|---|---|---|
| `rider-chromium` | Desktop Chrome | UI / safe specs, fully parallel |
| `rider-creates-ride` | Desktop Chrome | Ride-creating + dispatch specs, serialized (`workers: 1`) to respect rate limits and the shared DB |
| `rider-mobile-chrome` | Pixel 7 | Mobile Chrome |
| `rider-mobile-safari` | iPhone 14 | Mobile Safari (WebKit) |

## Reports

- **Playwright HTML report:** `npm run report`
- **Custom dashboard:** `npm run report:dashboard` → `dashboard-report.html`
- **JUnit XML:** `results.xml`
- **JSON:** `test-results.json`

The dashboard **pass rate is computed over executed tests only** — skipped tests are excluded
(they didn't run) and flaky tests count as passes (they passed on retry):
`passRate = (passed + flaky) / (passed + failed + flaky)`. Total and Skipped are still shown
separately, so intentional skips are visible but don't distort the health percentage.

## Environment Configuration

All environment-specific data lives in **`utils/rider-config.ts`**:
- Rider web app URLs, org codes, stops, and phone numbers per environment
- `driverApi` block (base URL, Basic-auth gateway, test drivers) for the dispatch suite
- Safety flags: `canCreateRides`, `allowCancelSmoke`, `allowDispatchLifecycle`

The runtime env vars are `ENV` / `CI` (set on the command line or by CI) and, for the tests that
call the Driver API, its credentials. This repo is public, so **no credential is stored in the code**:
copy `.env.example` to `.env` (git-ignored) and fill in the values locally; CI reads them from repo
secrets. Without them, the dispatch-lifecycle and Pick Me driver tests skip and name what's missing.

## CI/CD

GitHub Actions workflows in `.github/workflows/`:

| Workflow | Trigger (UTC) | Runs |
|---|---|---|
| `playwright.yml` | push / PR / manual | PR validation (staging smoke) |
| `rider-staging.yml` | Sun/Tue/Thu 21:07 (smoke) · Sat 21:07 (regression) · manual; scheduled runs only start 09:00–15:59 IST | staging |
| `rider-preproduction.yml` | Sun/Tue/Thu 21:22 (smoke) · Sat 23:22 (regression) · manual; scheduled runs only start 09:00–15:59 IST | preproduction (full suite, own DB) |
| `rider-production.yml` | Sun/Tue/Thu 22:32 · manual; only starts 00:00–04:59 US Eastern; switched off for now | production — `@ui-only \| @prod`, 1 worker |
| `qa-agent.yml` | Sun/Tue/Thu 22:52 · manual; scheduled runs only start 09:00–15:59 IST | report-only QA agent (staging by default) |

### Scheduled runs: one test run at a time across the three suites

The rider, operator (`ai-tms-playwright-e2e-tests`) and driver app (`tms-driverapp-e2e-tests`) suites
share the test orgs, the AUTOFR Pick Me routes 2499/2500 and drivers 3656/3657, and staging slows down
sharply when two runs overlap. So no two test runs of these suites run at the same time.

1. **Shared timetable** (UTC; IST = +5:30), changed 2026-12-30 so that every run lands in India daytime:

   | Suite | Slots |
   |---|---|
   | Operator | staging smoke Sun–Thu 21:32 · preprod Sun–Thu 21:42 · regression Mon/Wed 22:27 · Pick Me Mon/Wed 23:12 · QA agent Sun/Tue/Thu 23:42 · production daily 00:07 · full suite Fri 21:07 · Pick Me expiry Mon–Fri 16:10 |
   | Rider | staging Sun/Tue/Thu 21:07 · preprod Sun/Tue/Thu 21:22 · production Sun/Tue/Thu 22:32 · QA agent Sun/Tue/Thu 22:52 · regression Sat: staging 21:07, preprod 23:22 |
   | Driver app | staging Mon/Wed 21:02 · Pick Me staging Mon/Wed 23:52 · production Fri 22:32 · preprod Fri 23:02 |

   The rider staging, preprod and QA agent slots are set for **India daytime** (US night), so the runs
   don't load the PHP server in US working hours. GitHub starts them about 6.5–11 h late, so a slot on
   the evening before lands around 09:00–15:00 IST the next day. `.github/scripts/india_day_window.sh`
   checks the real start time, before the job and (staging, preprod) again after the queue wait: a
   scheduled run outside 09:00–15:59 IST is skipped and posts nothing to Slack. Manual runs are not
   restricted.

   Each slot starts after the usual end of the one before, across the three suites (full table with run
   lengths: operator repo, `.github/workflows/README.md`). The two long rider regressions run on Sunday
   (IST), when nothing else does. Production uses its own window, `.github/scripts/us_night_window.sh`
   (00:00–04:59 US Eastern, manual runs included).

2. **One queue** (`.github/scripts/wait_for_env_turn.sh`, the same script in all three repos except for
   each repo's own workflow names). GitHub starts scheduled runs 5–17 h late on these repos (December
   2026), so the times alone cannot prevent overlaps. Every test job first waits while any earlier
   unfinished test run (ordered by start time, then run id) exists in any of the three repos. After
   90 min (30 min for the QA agent) it goes ahead with a warning in the log, so a failure in a shared Pick
   Me or dispatch test can be read as a possible overlap. The suite type (smoke / regression) is chosen
   from the cron that fired (`github.event.schedule`), never from the clock. While the repos are public
   the job's own `GITHUB_TOKEN` can read the other repos' runs; once they are private, it needs a token
   with **Actions: read** on all three repos.

Each run posts a **Slack** summary (total / passed / failed / flaky / duration) with a **View Report
Results** button linking to the custom dashboard published to **GitHub Pages** (per-run URL).

## GitHub Secrets

```
SLACK_WEBHOOK_URL              # optional — Slack notifications
GITHUB_TOKEN                   # provided automatically (Pages publish)
PREPROD_DRIVER_BASIC_USER      # driver-API gateway Basic auth user (dispatch-lifecycle, Pick Me drivers)
PREPROD_DRIVER_BASIC_PASS      # driver-API gateway Basic auth password
DISPATCH_DRIVER1_PASSCODE      # passcode of driver 5086 (assigner, preproduction / production)
DISPATCH_DRIVER2_PASSCODE      # passcode of driver 5087 (assignee)
STAGING_PICKME_DRIVER1_PASSCODE  # passcode of Pick Me driver 3656 (staging)
STAGING_PICKME_DRIVER2_PASSCODE  # passcode of Pick Me driver 3657 (staging)
```
