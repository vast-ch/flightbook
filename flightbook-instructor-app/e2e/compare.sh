#!/usr/bin/env bash
# Visual + functional regression check of the working tree against a base ref.
#
#   ./compare.sh            # baseline from main
#   ./compare.sh 62cc47a    # baseline from any commit/branch
#   ./compare.sh --dev      # working tree as a development build (any ref)
#
# 1. builds the base ref in a temporary git worktree and records screenshot
#    baselines from it (playwright --update-snapshots),
# 2. builds the current working tree and runs the suite against those
#    baselines. Failures, with expected/actual/diff images, land in
#    out/results and the HTML report in out/report (`npm run report`).
#
# The baselines are recorded from the specs that take screenshots
# (BASELINE_SPECS): the screens and the use cases. tests/bugfix/ describes
# behaviour the base ref may not have yet — that is the point of a bug-fix
# test — so it runs against the working tree only. A use case for a feature
# the base ref doesn't have yet fails there too: leave it out of
# BASELINE_SPECS for that comparison.
#
# --dev builds the working tree in development mode. Its console errors fail
# the tests (the specs assert none), so it catches what only dev mode reports:
# ExpressionChangedAfterItHasBeenChecked (NG0100), above all — with zoneless
# change detection that is the sign of a value changed without notifying
# Angular, which the production build just shows stale. The baselines still come
# from a production build of the base ref: both builds render the same.
set -euo pipefail

DEV=0
if [ "${1:-}" = "--dev" ]; then DEV=1; shift; fi
BASE_REF="${1:-main}"
BASELINE_SPECS="${BASELINE_SPECS:-tests/routes.spec.ts tests/use-case}"
E2E="$(cd "$(dirname "$0")" && pwd)"
APP="$(dirname "$E2E")"
REPO="$(git -C "$APP" rev-parse --show-toplevel)"
OUT="$E2E/out"
WORKTREE="$OUT/base-worktree"
BASE_WWW="$OUT/base-www"
DEV_WWW="$OUT/dev-www"
# Production build: its API URL is a placeholder that serve.mjs fills with the
# e2e API's URL, so the suite never touches a dev API on :8282.
BUILD=(npx ng build)
mkdir -p "$OUT"

echo "▶ building base ref '$BASE_REF'"
git -C "$REPO" worktree remove --force "$WORKTREE" 2>/dev/null || true
git -C "$REPO" worktree add --detach "$WORKTREE" "$BASE_REF" >/dev/null
(
  cd "$WORKTREE/flightbook-instructor-app"
  npm ci --no-audit --no-fund >/dev/null
  "${BUILD[@]}" >/dev/null
)
rm -rf "$BASE_WWW"
cp -R "$WORKTREE/flightbook-instructor-app/dist/flightbook-instructor-app/browser" "$BASE_WWW"
git -C "$REPO" worktree remove --force "$WORKTREE"

if [ "$DEV" = 1 ]; then
  echo "▶ building working tree (development)"
  # Its API URL is the dev default, which serve.mjs replaces like the placeholder.
  (cd "$APP" && npx ng build -c development --output-path "$DEV_WWW" >/dev/null)
  TEST_WWW="$DEV_WWW/browser"
else
  echo "▶ building working tree"
  (cd "$APP" && "${BUILD[@]}" >/dev/null)
  TEST_WWW="$APP/dist/flightbook-instructor-app/browser"
fi

cd "$E2E"
echo "▶ recording baselines from '$BASE_REF'"
./stack/up.sh >/dev/null
rm -rf __screenshots__
# shellcheck disable=SC2086
E2E_WWW="$BASE_WWW" npx playwright test $BASELINE_SPECS --update-snapshots --reporter=dot || {
  echo "✘ the base ref itself fails the suite — fix the tests or pick another base"; exit 1;
}

echo "▶ testing working tree against '$BASE_REF'"
./stack/up.sh >/dev/null
E2E_WWW="$TEST_WWW" npx playwright test
