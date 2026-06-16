# Subagent Usage Log

A record of **which AI subagents were used, when, and why** while building this project — part
of showing the agentic-AI workflow, not just the final artifact. For the *narrative* of human
design decisions that overrode the AI, see [`writeup.md`](./writeup.md) (AI Collaboration); this
file is the granular per-phase log.

## Policy

- **`code-reviewer`** runs after every **non-trivial** change (new feature, refactor, multi-file
  or phase-scoped work) — before the work is declared complete. Running tests + a type check is
  not a substitute for a review pass. Trivial changes (typos, one-line fixes, comments) skip it.
- **`security-reviewer`** runs **additionally** when a change touches **authentication, user
  input, API endpoints, sensitive data/secrets, or protocol surface**. It is intentionally *not*
  run when none of those apply (running it on a pure, no-secret module would be theatre).
- Reviewers run in **parallel** when both apply. Every **CRITICAL/HIGH** finding is fixed before
  the work is reported done; **MEDIUM/LOW** are fixed or explicitly acknowledged.

## Planning

Exploration and planning were done **directly** (reading the repo, drafting plans), **without**
`Explore` or `Plan` subagents — the codebase was authored in-session, so there was nothing to
fan out and re-discover. Each phase was planned into a committed plan under
[`.claude/plans/`](../.claude/plans/) and reviewed by the human before implementation.

## Phase 2 — deterministic logic module (`src/triage.js`, `src/summary.js`, `evals/`)

| Subagent | Used? | Why / outcome |
|----------|-------|---------------|
| `code-reviewer` | ✅ | Reviewed the logic module + tests + dataset. Verdict: **no CRITICAL/HIGH**. MEDIUM (validate `summarize` inputs; document the duplicate billing thresholds) and LOW (regex leniency comment, decimal-safe amount formatting, multi-outage ordering test, `priority` doc note) findings were **all fixed**; conceptual test coverage totals 55 cases across the two `node:test` files, including the 20 dataset-driven triage cases. |
| `security-reviewer` | ❌ (deliberate) | A pure, dependency-free module with **no** auth, user-input boundary, API endpoint, or secret surface — nothing for a security pass to act on. Stated explicitly to satisfy the workspace review rule rather than skipped silently. |

## Phase 3 — n8n workflow + Gemini wiring (`workflow/arcvault_triage.json`, prompts)

| Subagent | Used? | Why / outcome |
|----------|-------|---------------|
| `code-reviewer` | ✅ (required) | Reviewed the mirrored Code-node logic vs `src/` and the workflow structure. Verdict: **no CRITICAL**, **2 HIGH** — (1) Merge "by position" was fragile, (2) the inline node dropped the modules' fail-fast validation. **Both fixed:** Merge now keys on `id` (carried through both Parse branches); the Code node fails *safe* on malformed Gemini output (`parse_error` escalation, missing confidence → escalate, guarded `core_issue`/category label so no `"undefined"` reaches a human). MEDIUM (prompt drift) and LOW (silent parse errors) addressed too. Pure-logic mirror confirmed faithful across all 20 dataset rows. |
| `security-reviewer` | ✅ (required) | Verdict: **no CRITICAL/HIGH; APPROVE.** Secret handling **PASS** after hardening: the Gemini key is injected from `GEMINI_API_KEY` into the `x-goog-api-key` header at runtime, never hardcoded in the workflow JSON, URL, repo, git history, or output records. Webhook.site egress is gated by `WEBHOOK_SITE_URL` (unset = no-op) and is non-fatal; the accepted local-demo tradeoff is that `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` makes `$env` values readable in node execution data. MEDIUM: (M1) webhook input validation — **added** type checks + length cap + unique `id`; auth/rate-limit/size-cap **acknowledged** as production work in `writeup.md`. (M2) prompt injection — **mitigated** via the `<customer_message>` untrusted-data delimiter + clause (and bounded by `responseSchema` + deterministic escalation). LOW: webhook now responds `onReceived` (no internal-record echo); downstream output-encoding noted in `writeup.md`. |

> The pure-logic mirror is verified offline (the workflow's Triage Code body reproduces the
> tested `src/triage.js` results across all 20 rows, and fails safe on injected malformed
> input). The live end-to-end run (which needs a Gemini key) is a separate verification step,
> not a subagent.
