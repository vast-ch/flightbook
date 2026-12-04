# flightbook-instructor-app e2e

Playwright tests that run the **built** instructor app against a **real, local
flightbook-api** with seeded data. Two uses: "does everything still look and
behave the same?" after a change or upgrade, and pinning down reported bugs.

- `tests/routes.spec.ts` — every screen: loads without console errors, stays on
  its URL, shows its data, and matches a screenshot baseline. Also screenshots
  the screen scrolled to the bottom and with its first `mat-select` open.
- `tests/bugfix/` — one spec per reported bug, describing the *expected*
  behaviour. They clean up what they create.
- `tests/use-case/` — whole user journeys, step by step, checked on screen and
  in the database, with a screenshot baseline for every step's screen.
  - `enrollment.spec.ts`: following an invitation link as a student (with and
    without an existing account), team member and tandem pilot, and with an
    invalid token.
  - `student.spec.ts`: adding a student (the e-mail form); with flight
    validation: control sheet, note, validating and rejecting a flight (the
    comment on hover), the "alone" toggle, printing the flightbook (the PDF
    tab is screenshotted), archiving and what an archived student still
    allows, switching students; the same without validation, switched off in
    the configuration; the rest of a student's page: sorting the list, rating
    the level and an exercise, the theory exam date (date picker), editing
    and deleting a note, the tandem switch (a tandem student only has tandem
    flights) and an archived student's appointment switch.
  - `appointment.spec.ts`: appointment types with defaults (set up in the
    configuration) taken over by a new appointment with max participants,
    students and guests; students subscribing through the student API (with
    comments, more than there are places), the registrations with waiting
    list, someone leaving and the first one waiting moving up, confirming,
    printing the registration list, the state and instructor filters, the
    calendar (dates, type colours, dropping a type on a day); an appointment
    without types (waiting list, edit, print); deleting an appointment.
  - `tandem-pilot.spec.ts`: adding a tandem pilot (the e-mail form and its
    notification); one additional flight field of each type (set up in the
    configuration); the tandem pilot, through the mobile app's API calls,
    choosing the school as tandem provider, logging flights with a tandem
    glider (refused while a required field is missing or a value is wrong)
    and passenger confirmations; the pilot's page with the confirmations and
    the flights with the additional fields, paying a flight out with the
    amount and rejecting one with a comment (shown on hover).
  - `configuration.spec.ts`: the settings (comments on subscription, the
    start page and where `/` leads, the Google calendar with Google's answers
    given in the browser), the team (pages of four, inviting, removing after
    cancelling once, who can't be removed), appointment types (add, rename,
    colour, archive), tandem fields (edit, disable, reorder by drag), and
    switching schools as the co-instructor (cards, menu, students page).
  - `export.spec.ts`: the instructor's training days as PDF (and a filter
    that finds nothing); a tandem pilot's and all pilots' flights and
    passenger confirmations as Excel files, read back cell by cell, for the
    current month and for a range typed in.
  - `account.spec.ts`: the login page (French and back, a wrong password), a
    pilot without a school (the "no school" page), registering a school,
    logging in to it, changing the password, logging out, "password
    forgotten".

Screens are captured in Chrome at 1440×900, German (`de-CH`).

## Requirements

Docker, Google Chrome, Node. Nothing talks to a real external service.

The e2e API listens on **:8283** and the fake Keycloak on **:8284**, so a
local dev API on :8282 can keep running. Set `E2E_API_PORT` /
`E2E_KEYCLOAK_PORT` to use other ports (`stack/up.sh` refuses to start if one
is taken).

## Usage

```sh
cd flightbook-instructor-app/e2e
npm install

# Compare the working tree against main (or any ref): builds both, records
# baselines from the base, runs the suite against the working tree.
./compare.sh            # or: ./compare.sh <ref>
npm run report          # HTML report with expected / actual / diff images

# The same with the working tree as a development build: Angular's dev-only
# checks throw, and the console errors fail the tests.
./compare.sh --dev      # or: ./compare.sh --dev <ref>
```

Run `--dev` too after a change to change detection. With zoneless change
detection, a value changed without notifying Angular (an object a dialog or a
callback edits in place) only shows as a stale screen in the production build,
which a later reload often repaints before a test looks. The development build
reports it as `ExpressionChangedAfterItHasBeenCheckedError` (NG0100).

Or step by step:

```sh
npm run stack:up        # Postgres in Docker + API on :8283 + seed data
npm run build:app       # production ng build → ../dist/…/browser
npm run baseline        # record screenshots from the current build
npm test                # compare against them
npm run stack:down
```

`E2E_WWW=<dir>` serves a different build (e.g. one made from another branch).
`npm run build:app:dev` makes a development build in `out/dev-www`: test it with
`E2E_WWW=out/dev-www/browser npm test`.

### Video

```sh
npm run use-cases:video   # or: npm run test:video for the whole suite
npm run report            # each test has its video
```

`E2E_VIDEO=1` records every test to `out/results/<test>/video.webm`, slowed
down by `E2E_SLOWMO` ms per action (default 300), and the use cases hold each
step on screen for a moment. Playwright clears `out/results` on every run, so
the next run without video removes them again. Needs Playwright's ffmpeg once:
`npx playwright install ffmpeg`.

## How it works

- **Build and API URL:** the production build, as deployed. Its API URL is the
  placeholder `REPLACE_API_URL`, which the Docker image fills at container
  start (`entryPoint.sh`); `serve.mjs` does the same on the fly with the e2e
  API's URL. The API takes its port from `PORT` (fallback 8282).
- **Database:** `postgis/postgis:15-3.4`, the image flightbook-api's own e2e
  tests use; the API runs its migrations on startup.
- **Login:** the API's auth guard falls back to legacy JWTs signed with
  `JWT_SECRET`. `stack/seed.mjs` mints one for the seeded instructor and the
  tests put it in `localStorage.access_token`.
- **Keycloak:** `stack/fake-keycloak.mjs` stands in for it, so the login and
  account-creation screens run through the API's real Keycloak code: it signs
  RS256 tokens with a key made at start-up, serves their JWKS, and keeps users
  in memory (`out/keycloak.log` lists every request). `seed.mjs` registers the
  pilot with a login (`SEED.existingPilot`) there.
- **Enrollment use cases:** invitations are created through the API's
  enrollment endpoints as the school admin; the token is read from the
  database, as the e-mail is not sent. Paying is simulated the way Stripe
  ends it, by opening `/enrollments/:token/success`. The payment-status
  request is answered in the browser with "not paid" (what the API answers
  for such a pilot), because the API would ask Stripe for it.
- **Seed data** lives in `tests/seed-data.js`, shared by the seeder and the
  assertions: an instructor (admin of the school) and a second team member,
  a school with school and
  tandem module and flight validation on, 17 students (the first three with
  a glider, places and flights, some validated), a tandem pilot and a pilot
  with a login but no role at the school, all inserted as SQL. The second
  team member also owns a second school (no tandem module, its own student
  and appointment type), for switching schools.
  Appointments are created by each spec and removed afterwards, relative to
  the database's "today".
- **Baselines:** `compare.sh` records them from `tests/routes.spec.ts` and
  `tests/use-case/` (`BASELINE_SPECS` to change that). Bug-fix specs describe
  behaviour the base ref may not have yet, so they run against the working
  tree only. The same goes for a use case of a feature the base ref doesn't
  have yet: run `BASELINE_SPECS=tests/routes.spec.ts ./compare.sh` then.
  Use-case screenshots are taken when a step is reached, before anything is
  typed, so they only show fixed data (the accounts a flow creates have fixed
  e-mails and are removed in the database and the fake Keycloak after each
  test).
- **Fonts:** Google Fonts (Sora, Material Icons/Symbols) are downloaded once
  into `.cache/fonts/` (not committed) and served from there, so icons render
  as icons and runs stay offline. Delete the folder to pick up new versions.
- **E-mails** are not sent: the API only sends them with `ENV` set to `dev`
  or `prod`.
- **Stability:** `de` locale, Europe/Zurich, reduced motion, one worker, no
  network beyond localhost apart from the font cache's first fill. External
  images get a blank pixel, everything else external is blocked.
  `screenshot.css` hides focus indicators while capturing. Scrollbars are
  switched off (`scrollbar-width: none`, set in `tests/fixtures.ts`):
  Chrome follows macOS's scrollbar setting, and with "automatic" a mouse
  connecting or disconnecting changes their width (and that of the gutter
  `scrollbar-gutter: stable` keeps), which shifts every scrolling table.
  `student.spec.ts` and `export.spec.ts` fix the browser clock (22.10.2026),
  because the app fills in today's date itself (new note, printout, the
  export's month).
  `appointment.spec.ts` can't: the API decides what is upcoming or past and
  whether a deadline has passed by the real date. Its appointments are dated
  relative to today, so it runs on any day, but its screenshots show those
  dates: a baseline only matches on the day it was recorded (`compare.sh`
  records it in the same run). Recording writes the day to
  `__screenshots__/<project>/appointment.recorded-on`; on any other day the
  spec stops before its first step and says how to re-record.
  `tandem-pilot.spec.ts`, `configuration.spec.ts` and `account.spec.ts` show
  no dates that depend on the day.
- **Mobile app requests** (a student subscribing to an appointment, a tandem
  pilot logging a flight or a passenger confirmation) use a legacy JWT for
  that user, signed in the spec with the same `JWT_SECRET` (`tokenFor` in
  `tests/fixtures.ts`).
- **Baselines** (`__screenshots__/`) are not committed: they depend on the
  machine's Chrome and fonts, and `compare.sh` regenerates them from the base
  ref every time.
