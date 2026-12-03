#!/bin/bash
set -e

# mise
eval "$(mise activate bash)"
mise fmt
mise install

# TypeScript
aube install --frozen-lockfile
# Monty WASI shim: Apache-2.0 with additional redistribution permissions.
# fast-sha256 (via @anthropic-ai/sdk in the harness example): Unlicense.
# @bufbuild/protobuf (via @ag-ui/encoder in the AG-UI example): both permissive.
mise run licenses node '(Apache-2.0 WITH LLVM-exception)' Unlicense '(Apache-2.0 AND BSD-3-Clause)'
aube audit --fix update --ignore-unfixable
aube run prune
aube run check:write
aube run build
aube run typecheck
# Workspace packages (the example agent) typecheck against the built dist.
aube -r run typecheck
aube run test
# --no-git-checks lets the dry-run run on any branch (publish itself would still gate on main).
aube publish --dry-run --no-git-checks

# Run shared lint tasks
mise run gha-lint
mise run shell-lint

# Check for uncommitted changes
git diff --exit-code
