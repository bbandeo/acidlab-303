#!/usr/bin/env bash
set -euo pipefail

root=$(git rev-parse --show-toplevel)
cd "$root"

[[ $(git branch --show-current) == feature/creative-lab-a1 ]] || {
  echo "Expected feature/creative-lab-a1"
  exit 2
}

export ACIDLAB_SDD_ROOT="${ACIDLAB_SDD_ROOT:-$HOME/.claude/plugins/cache/claude-plugins-official/superpowers/7.0.2/skills/subagent-driven-development}"

plan=docs/superpowers/plans/2026-11-28-a1-pattern-mutation-plan.md
spec=docs/superpowers/specs/2026-11-28-creative-lab-design-v1.1.md

for f in "$plan" "$spec" \
  "$ACIDLAB_SDD_ROOT/SKILL.md" \
  "$ACIDLAB_SDD_ROOT/scripts/task-brief" \
  "$ACIDLAB_SDD_ROOT/scripts/review-package" \
  "$ACIDLAB_SDD_ROOT/scripts/sdd-workspace" \
  ".claude/settings.lean.json" \
  ".claude/mcp.lean.json"; do
  test -f "$f" || { echo "Missing: $f"; exit 2; }
done

unset ACIDLAB_HARNESS ACIDLAB_HARNESS_ROOT
unset ACIDLAB_LEAN

export DISABLE_OMC=1
export CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=0
export CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1

exec claude \
  --model sonnet \
  --effort low \
  --agent acidlab-lean-coordinator \
  --settings "$root/.claude/settings.lean.json" \
  --strict-mcp-config \
  --mcp-config "$root/.claude/mcp.lean.json" \
  --permission-mode default \
  "Execute approved A1 using native Superpowers SDD.

Plan: $plan
Spec: $spec
SDD: $ACIDLAB_SDD_ROOT

Resume from ledger and Git.
Use sequential foreground subagents.
Follow SDD model routing and review rules.
Pass brief paths, not full documents.
Reuse valid test evidence.
No duplicate reviews or optional agents.
Minimal narration and compact reports.
No inline implementation.
No publication or worktree cleanup."
