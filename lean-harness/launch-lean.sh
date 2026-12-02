#!/usr/bin/env bash
set -euo pipefail
root=$(git rev-parse --show-toplevel)
cd "$root"
[[ $(git branch --show-current) == feature/creative-lab-a1 ]] || { echo 'Expected feature/creative-lab-a1'; exit 2; }
: "${ACIDLAB_SDD_ROOT:?Set installed SDD skill directory}"
export ACIDLAB_SDD_ROOT=$(realpath "$ACIDLAB_SDD_ROOT")
for f in SKILL.md scripts/task-brief scripts/review-package scripts/sdd-workspace; do test -f "$ACIDLAB_SDD_ROOT/$f"; done
plan=docs/superpowers/plans/2026-11-28-a1-pattern-mutation-plan.md
spec=docs/superpowers/specs/2026-11-28-creative-lab-design-v1.1.md
test -f "$plan" && test -f "$spec"
unset ACIDLAB_HARNESS ACIDLAB_HARNESS_ROOT
export ACIDLAB_LEAN=1
exec claude --agent acidlab-lean-coordinator --settings "$root/.claude/settings.lean.json" --permission-mode default "Execute approved A1 using native Superpowers SDD. Plan: $plan. Spec: $spec. SDD root: $ACIDLAB_SDD_ROOT. Existing worktree is owner-prepared. T1–T8 sequential. Use absolute native script paths. Owner handles worktree cleanup and publication. Read existing native ledger before dispatch. No inline implementation."
