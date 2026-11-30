#!/usr/bin/env bash
# Visual + functional regression check of the working tree against a base ref.
#
#   ./compare.sh            # baseline from main
#   ./compare.sh 62cc47a    # baseline from any commit/branch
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
set -euo pipefail

BASE_REF="${1:-main}"
BASELINE_SPECS="${BASELINE_SPECS:-tests/routes.spec.ts tests/use-case}"
E2E="$(cd "$(dirname "$0")" && pwd)"
APP="$(dirname "$E2E")"
REPO="$(git -C "$APP" rev-parse --show-toplevel)"
OUT="$E2E/out"
WORKTREE="$OUT/base-worktree"
BASE_WWW="$OUT/base-www"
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

echo "▶ building working tree"
(cd "$APP" && "${BUILD[@]}" >/dev/null)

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
npx playwright test
