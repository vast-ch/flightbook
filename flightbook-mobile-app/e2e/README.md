# flightbook-mobile-app e2e

Playwright tests that run the **built** mobile app against a **real, local
flightbook-api** with seeded data. Made for upgrades (Ionic, Angular, …) where
the question is "does everything still look and behave the same?".

- `tests/routes.spec.ts` — every screen: loads without console errors, stays on
  its URL, shows its data, and matches a screenshot baseline. Also screenshots
  the screen scrolled to the bottom and with its first `ion-select` open.
- `tests/flows.spec.ts` — create/edit a glider, create a place, log a flight;
  checked on screen *and* in the API. These catch change-detection breakage a
  screenshot can't (e.g. zoneless Angular). They clean up what they create.

Screens are captured as an **iPhone 16e** (390×844 pt @3x) in Chrome, so Ionic
runs in iOS mode.

## Requirements

Docker, Google Chrome, Node. Nothing talks to a real external service.

The e2e API listens on **:8283**, so a local dev API on :8282 can keep
running. Set `E2E_API_PORT` to use another port (`stack/up.sh` refuses to
start if the port is taken).

## Usage

```sh
cd flightbook-mobile-app/e2e
npm install

# Compare the working tree against main (or any ref): builds both, records
# baselines from the base, runs the suite against the working tree.
./compare.sh            # or: ./compare.sh <ref>
npm run report          # HTML report with expected / actual / diff images
```

Or step by step:

```sh
npm run stack:up        # Postgres in Docker + API on :8283 + seed data
npm run build:app       # ng build --configuration docker → ../www/browser
npm run baseline        # record screenshots from the current build
npm test                # compare against them
npm run stack:down
```

`E2E_WWW=<dir>` serves a different build (e.g. one made from another branch).

### Change-detection check (zoneless / OnPush)

```sh
npm run test:cd         # or: ./cd-check.sh [playwright args]
```

Builds the app with the `e2e` configuration — dev mode, `environment.e2e.ts`,
which turns on `provideCheckNoChangesConfig({ exhaustive: true, interval })` —
into `out/cd-build`, and runs the whole suite against it with screenshots
skipped (`E2E_CD_CHECK=1`). A binding that changed without Angular being
notified logs NG0100, and every test fails on console errors. The default run
and `compare.sh` still test the production build.

`tests/interactions.spec.ts` covers the async interactions a migration tends
to break (filter count, date picker, statistics periods, IGC import via the
xc-score worker, place autocomplete, swipe-delete, infinite scroll, language
switch). It runs with `clock: 'running'`: under the default frozen clock RxJS
`debounceTime` never fires.

### Old-device compatibility check (iOS 16.4, Android WebView 111)

```sh
npm run check:compat    # or: node compat-check.mjs [existing-build-dir]
```

The app supports devices below Angular 22's minimum (Safari 17, Chrome 119):
iOS 16.4 (`IPHONEOS_DEPLOYMENT_TARGET`) and, on Android (minSdk 24), System
WebView 111 - the `browserslist` floor. The WebView updates through the Play
Store, but stops at Chrome 119 on Android 7 and 138 on Android 8/9.

`browserslist` makes esbuild lower syntax and CSS for these targets - but not
runtime APIs. This builds production into `out/compat-build` and scans the
bundle for APIs newer than each target (`Promise.withResolvers`,
`Object.groupBy`, the Set methods, `Array.fromAsync`, `URL.canParse`,
`@starting-style`, ...), reporting per target. Known-safe uses
(feature-detected, or a library's own method of the same name) are `allow`
rules in `compat-check.mjs`. A finding means: add a targeted polyfill to
`src/polyfills.ts`, or an `allow` rule after checking the printed context. Run
it after Angular, Ionic or library upgrades. It is a pattern scan, so a run in
an iOS 16.4 simulator / old-WebView emulator is still the real test after a
major upgrade.

## How it works

- **Build and API URL:** the `docker` build configuration, as in the PWA
  image. Its API URL is the placeholder `REPLACE_API_URL`, which the image
  fills at container start (`entryPoint.sh`); `serve.mjs` does the same on
  the fly with the e2e API's URL. The API takes its port from `PORT`
  (fallback 8282).
- **Database:** `postgis/postgis:15-3.4`, the image flightbook-api's own e2e
  tests use; the API runs its migrations on startup.
- **Login:** the API's auth guard falls back to legacy JWTs signed with
  `JWT_SECRET`. `stack/seed.mjs` mints one for the seeded user and the tests
  put it in `localStorage.access_token`, so Keycloak is never needed. The real
  login screen is only screenshotted, not exercised.
- **Seed data** lives in `tests/seed-data.js`, shared by the seeder and the
  assertions. Places, gliders and flights go through the API; the school side
  (school, instructor, student + control sheet, appointments with a
  subscription, tandem pilot + passenger confirmations, emergency contact) has
  no student-facing create endpoints, so `stack/seed.mjs` inserts it as SQL.
  Appointments are relative to the database's "today".
- **Stability:** fixed clock (2026-10-22), `en` locale, Europe/Zurich, Ionic
  animations off, one worker, no network beyond localhost (map tiles get a
  blank image). `screenshot.css` hides focus indicators while capturing:
  where Ionic puts focus in an opened overlay is a race.
- **Baselines** (`__screenshots__/`) are not committed: they depend on the
  machine's Chrome and fonts, and `compare.sh` regenerates them from the base
  ref every time.

## Known

- The control sheet logs `Cannot read properties of null (reading
  'altitudeFlight')` for a user *without* a control sheet — a pre-existing app
  bug. The seeded user has one, so the suite doesn't hit it.
- Not covered: native Capacitor plugins, the instructor-side views.
