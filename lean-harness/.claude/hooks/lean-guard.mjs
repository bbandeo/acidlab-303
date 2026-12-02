import { readFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
export function check(e, root, sdd=process.env.ACIDLAB_SDD_ROOT) {
 const t=e.tool_name, i=e.tool_input??{}, role=e.agent_type??'';
 const child=Boolean(e.agent_id) && role!=='acidlab-lean-coordinator';
 const worker=child && role==='acidlab-lean-worker';
 const reviewer=child && role==='acidlab-lean-reviewer';
 const coordinator=!child && (!role || role==='acidlab-lean-coordinator');
 if (t==='Agent'||t==='Task') return coordinator && ['acidlab-lean-worker','acidlab-lean-reviewer'].includes(i.subagent_type) && ['haiku','sonnet','opus'].includes(i.model) ? null : 'Only coordinator may dispatch named roles with explicit model';
 if (['Write','Edit','MultiEdit','NotebookEdit'].includes(t)) {
  const p=i.file_path??i.notebook_path;
  if(typeof p!=='string') return 'Missing path';
  const r=relative(root,resolve(e.cwd??root,p));
  if(!r || r.startsWith('..') || isAbsolute(r)) return 'Outside worktree';
  if (r.startsWith('.superpowers/sdd/')) return coordinator||worker ? null : 'Reviewer is read only';
  if (!worker) return 'Only worker may edit product';
  if (/^(\.claude(?:\/|$)|\.git(?:\/|$)|\.superpowers(?:\/|$)|docs\/superpowers(?:\/|$)|docs\/harness(?:\/|$)|scripts\/harness(?:\/|$)|CLAUDE[^/]*\.md$)/.test(r)) return 'Protected path';
  return null;
 }
 if(t==='Bash') {
  const c=i.command??'';
  if(/\b(?:git\s+(?:push|merge|tag|reset|clean|rebase|checkout|switch)|gh\s+(?:release|pr)|npm\s+publish)\b/.test(c)) return 'External or destructive operation prohibited';
  if(/\bgit\s+worktree\b/.test(c) && c.trim()!=='git worktree list') return 'Worktree changes require owner';
  if(reviewer||(!worker&&!coordinator)) return 'Read-only or unknown agent';
  if(coordinator) {
   // Native SDD scripts and simple read-only Git commands only; no shell chaining.
   if(/[;&|`$<>\n\r]/.test(c)) return 'Coordinator shell composition prohibited';
   if(/^git (?:status|log|diff|rev-parse|rev-list|merge-base|show|branch --show-current|worktree list)(?: [\w./@=:+^-]+)*$/.test(c)) return null;
   const m=/^bash ([\w./-]+) ([\w./ -]+)$/.exec(c);
   if(m && sdd && ['sdd-workspace','task-brief','review-package'].some(n=>m[1]===resolve(sdd,'scripts',n))) return null;
   return 'Coordinator Bash limited to native SDD packaging and Git inspection';
  }
 }
 return null;
}
if(process.argv[1] && resolve(process.argv[1])===new URL(import.meta.url).pathname && process.env.ACIDLAB_LEAN==='1') {
 try {const e=JSON.parse(readFileSync(0,'utf8')); const reason=check(e,process.env.CLAUDE_PROJECT_DIR??process.cwd()); if(reason){console.error(reason);process.exitCode=2;}} catch(e){console.error('Lean guard: '+e.message);process.exitCode=2;}
}
