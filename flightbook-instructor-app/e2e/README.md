# flightbook-instructor-app e2e

Playwright tests that run the **built** instructor app against a **real, local
flightbook-api** with seeded data. Two uses: "does everything still look and
behave the same?" after a change or upgrade, and pinning down reported bugs.

- `tests/routes.spec.ts` — every screen: loads without console errors, stays on
  its URL, shows its data, and matches a screenshot baseline. Also screenshots
  the screen scrolled to the bottom and with its first `mat-select` open.
- `tests/bugfix/` — one spec per reported bug, describing the *expected*
  behaviour. They clean up what they create.

Screens are captured in Chrome at 1440×900, German (`de-CH`).

## Requirements

Docker, Google Chrome, Node. Nothing talks to a real external service.

The e2e API listens on **:8283**, so a local dev API on :8282 can keep
running. Set `E2E_API_PORT` to use another port (`stack/up.sh` refuses to
start if the port is taken).

## Usage

```sh
cd flightbook-instructor-app/e2e
npm install

# Compare the working tree against main (or any ref): builds both, records
# baselines from the base, runs the suite against the working tree.
./compare.sh            # or: ./compare.sh <ref>
npm run report          # HTML report with expected / actual / diff images
```

Or step by step:

```sh
npm run stack:up        # Postgres in Docker + API on :8283 + seed data
npm run build:app       # production ng build → ../dist/…/browser
npm run baseline        # record screenshots from the current build
npm test                # compare against them
npm run stack:down
```

`E2E_WWW=<dir>` serves a different build (e.g. one made from another branch).

## How it works

- **Build and API URL:** the production build, as deployed. Its API URL is the
  placeholder `REPLACE_API_URL`, which the Docker image fills at container
  start (`entryPoint.sh`); `serve.mjs` does the same on the fly with the e2e
  API's URL. The API takes its port from `PORT` (fallback 8282).
- **Database:** `postgis/postgis:15-3.4`, the image flightbook-api's own e2e
  tests use; the API runs its migrations on startup.
- **Login:** the API's auth guard falls back to legacy JWTs signed with
  `JWT_SECRET`. `stack/seed.mjs` mints one for the seeded instructor and the
  tests put it in `localStorage.access_token`, so Keycloak is never needed.
- **Seed data** lives in `tests/seed-data.js`, shared by the seeder and the
  assertions: an instructor (admin of the school), a school with school and
  tandem module on, 17 students and a tandem pilot, all inserted as SQL.
  Appointments are created by each spec and removed afterwards, relative to
  the database's "today".
- **Baselines:** `compare.sh` records them from `tests/routes.spec.ts` only
  (`BASELINE_SPECS` to change that). Bug-fix specs describe behaviour the base
  ref may not have yet, so they run against the working tree only.
- **Stability:** `de` locale, Europe/Zurich, reduced motion, one worker, no
  network beyond localhost. External images get a blank pixel, everything
  else external is blocked, including Google Fonts: screens render in the
  fallback font and Material icons show as their ligature text. That is
  deterministic, but icon changes are not visible. `screenshot.css` hides
  focus indicators while capturing.
- **Baselines** (`__screenshots__/`) are not committed: they depend on the
  machine's Chrome and fonts, and `compare.sh` regenerates them from the base
  ref every time.
