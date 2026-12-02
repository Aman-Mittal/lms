#!/usr/bin/env bash
# Unit tests for the shared formatters, the problem-code messages and the confirm-dialog wording. Neither console has a unit runner, so this compiles them with the
# TypeScript the React console already has and runs them on Node's built-in test runner. Run from anywhere.
set -euo pipefail
cd "$(dirname "$0")"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
../react/node_modules/.bin/tsc --outDir "$out" --module commonjs --target es2022 --strict --skipLibCheck \
  --types node --typeRoots ../react/node_modules/@types confirm.ts confirm.test.ts format.ts format.test.ts problems.ts problems.test.ts feedback.ts fields.ts fields.test.ts small-ops.ts small-ops.test.ts consignment-bulk.ts consignment-bulk.test.ts fleet-assets.ts fleet-assets.test.ts fleet-stock.ts fleet-stock.test.ts
node --test "$out"/confirm.test.js "$out"/format.test.js "$out"/problems.test.js "$out"/fields.test.js "$out"/small-ops.test.js "$out"/consignment-bulk.test.js "$out"/fleet-assets.test.js "$out"/fleet-stock.test.js
