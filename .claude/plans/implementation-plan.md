# Valsoft AI Engineer Take-Home — ArcVault Intake & Triage Pipeline

## Context

This is a take-home assessment for an AI Engineer role at Valsoft. The task: build a
working, end-to-end agentic workflow that ingests unstructured customer requests for a
fictional company ("ArcVault"), then classifies, enriches, routes, and (where needed)
escalates them — processing the 5 assessment samples plus 15 curated edge cases.

**Why these choices:** ~60% of the grade is reasoning/prompts/communication, not whether
code runs (Prompt Quality 25% + System Design 20% + Documentation 15%). The assessment
explicitly rewards a clean, well-reasoned 4–6 step workflow over an over-engineered one and
caps effort at 3–5 hours. So the strategy is: build the minimal workflow that fully covers
all 6 required steps, then invest the bulk of the time in prompt rigor and a sharp write-up.

**Confirmed decisions:**
- **Orchestrator:** n8n, self-hosted via Docker (best tool-fit with Valsoft's stack; matches
  the requested deliverable — exported JSON + screenshots; strongest visual demo artifact).
- **LLM:** Gemini 2.5 Flash (free; native `responseSchema` enforces valid JSON server-side,
  de-risking the pipeline's most fragile point; low latency for a clean demo). The task is a
  low-complexity classification problem, so output reliability/cost were optimized over raw
  reasoning — this is the defensible interview answer.
- **Tooling scope (lean, calibrated):** project-specific `CLAUDE.md` + a small **tested
  standalone module** for the routing/escalation logic. Skip planner imports for the small
  pure-logic phase; run security review for the workflow phase because it has a webhook,
  HTTP egress, and an LLM key. The Gemini API key is handled via `GEMINI_API_KEY` env injection
  and noted in the write-up. AI-collaboration
  workflow is documented in prose in the write-up, not as a pile of committed agent files —
  that is what actually answers the interview's "what did the AI get wrong?" question.

## Build order (scaffolding first, not whole-project-at-once)

Per the user's workflow preference, build incrementally and confirm between phases:
1. Repo scaffolding: `CLAUDE.md`, `README.md`, directory layout, lean `.claude/`.
2. Extract + TDD the routing/escalation logic module (tests first).
3. Build the n8n workflow around it; wire Gemini + output sinks.
4. Prompts + run the 20 seeded inputs; capture artifacts.
5. Write-up + final review pass.

## Deliverables (Section 4 of the assessment)

1. **Working workflow** — exported n8n JSON + screenshots of each node with output (plus an
   optional short Loom).
2. **Structured output file** — JSON records for the 20-message seeded run (source of truth),
   plus an optional Webhook.site downstream-system simulation.
3. **Prompt documentation** — every LLM prompt, each with a one-paragraph rationale +
   tradeoffs + "what I'd change with more time."
4. **Architecture write-up** (1–2 pages) — system design, routing logic, escalation logic,
   production-scale changes, Phase 2 ideas.

## Architecture

```
Trigger (Webhook / manual array of 20) ── Step 1 Ingestion
        │
        ▼
Loop over items
        │
        ▼
  ┌─ Gemini call A (classification)  ── Step 2: {category, priority, confidence}
  ├─ Gemini call B (enrichment)      ── Step 3: {core_issue, identifiers[], urgency_signal}
  │     both run IN PARALLEL on the RAW message — independent, NOT chained
  └─ merge A + B
        │
        ▼
Code node (mirrors tested module)      ── Steps 4+6: deterministic routing + escalation
   pure function from src/triage.* (routing map + escalation rules)
        │
        ▼
Set/Function node                       ── Step 5: assemble final JSON + human summary
        │
        ├──► Manual Records Only → Write JSON file
        └──► POST to Webhook.site when WEBHOOK_SITE_URL is set
```

State: held per-item in the n8n execution (stateless between runs); persistence is
`output/records.json` for manual seeded runs, plus optional Webhook.site forwarding. This is
intentionally simple and called out as such in the write-up.

## Required steps → implementation

- **Step 1 Ingestion:** Webhook trigger (auto-start on POST). For the demo, also a manual
  trigger seeded with 20 messages so the run is reproducible.
- **Step 2 Classification:** dedicated Gemini call returns `category` (Bug Report | Feature
  Request | Billing Issue | Technical Question | Incident/Outage | Out of Scope), `priority`
  (Low|Medium|High), `confidence` (0–1). temperature=0 for consistency.
- **Step 3 Enrichment:** a **separate, independent** Gemini call (not chained off Step 2)
  returns `core_issue` (1 sentence), `identifiers` (array: account IDs, invoice #s, error
  codes), `urgency_signal`. Runs in parallel with Step 2 on the same raw message.
- **Step 4 Routing:** deterministic map — Bug Report/Incident→Engineering,
  Billing Issue→Billing, Feature Request→Product, Technical Question→IT/Security. Low-confidence
  or unmappable categories such as `Out of Scope` fall back to the Escalation queue. Logic lives
  in the tested `src/triage.*` module.
- **Step 5 Structured output:** assemble final JSON (all fields from 2–4 + 2–3 sentence
  human-readable summary), write manual seeded runs to file, and optionally POST every record
  to Webhook.site when `WEBHOOK_SITE_URL` is set.
- **Step 6 Escalation:** flag if `confidence < 0.70` OR rule match: regex for "outage" /
  "down for all users" / "multiple users affected"; numeric parse for billing delta > $500
  or one Billing Issue amount > $500.
  Flagged records route to the Escalation queue instead of the standard destination. Same
  tested module.

## Testable logic module (the engineering-signal piece)

Extract the deterministic routing + escalation rules into a pure, side-effect-free module
(`src/triage.js` or `.py`) — input: the LLM classification object; output: `{queue,
escalated, escalation_reasons[]}`. Unit-tested (TDD, tests first) covering every planted edge
case (#3 billing delta < $500 → not escalated; #5 outage keyword → escalated; out-of-scope
sentinel → unknown-category escalation). The n8n Code node **mirrors** this function inline
(n8n Code nodes can't import local files without extra config); the module is the authoritative,
version-controlled, tested source of truth. This separation (fuzzy classification in the LLM,
deterministic safety rules in tested code) is the headline architecture point — note the
n8n/module mirroring tradeoff explicitly in the write-up.

## Key design decisions to surface in the write-up

- **Hybrid escalation (the headline insight):** LLM self-reported confidence is poorly
  calibrated, so it's treated as a *soft* signal. Safety-critical escalation (outages, large
  billing errors) uses *deterministic* rules, not the model's confidence. LLM for fuzzy
  classification; hard-coded rules for the things that must not be missed.
- **Separate, independent LLM calls** for classification (Step 2) and enrichment (Step 3),
  run in parallel on the raw message and deliberately NOT chained. Rationale: focused prompts
  do each job better (quality = 25%), each gets its own schema/validation/retry, and failures
  are isolated (one bad response can't poison both). A combined call would only save trivial
  latency/cost at this scale while splitting model attention and coupling fate. Chaining
  enrichment off classification is explicitly rejected because it would let a misclassification
  compound into bad extraction.
- **The 5 planted inputs are called out, then extended by a 15-row edge-case dataset:**
  1. 403 after update → Bug Report; entities `jsmith`, error 403 → Engineering.
  2. Bulk export → Feature Request, low urgency → Product (clean baseline).
  3. Invoice $1,240 vs $980 = **$260 delta, under the $500 rule** → Billing, does NOT
     auto-escalate (demonstrates the threshold working as designed).
  4. Okta/SSO "evaluating" → originally treated as ambiguous in planning, but the live Gemini
     run confidently routes it as a Technical Question to IT/Security; this is documented rather
     than retrofitted in the write-up.
  5. Dashboard down, "multiple users affected" → Incident/Outage, High → **escalates** via
     keyword rule even if model confidence is high.
- **Accuracy note for the write-up:** of the recommended tools, only n8n (and Ollama) are
  truly open-source; the rest are proprietary free tiers — stated plainly for credibility.
- **AI-collaboration note (directly answers the interview's "what did the AI get wrong?"):**
  the write-up's AI-collaboration section must record that the AI initially proposed a single
  combined LLM call for classification + enrichment, and that I (the candidate) corrected this
  to **two separate, independent calls** to avoid coupling/error-compounding and improve
  per-task prompt quality and failure isolation. Frame as a concrete example of reviewing and
  overriding AI suggestions rather than accepting them. Also note the calibration decisions
  (lean tooling, templated summary) as deliberate human choices.

## Prompt strategy

Separate, focused prompts per LLM call (each independently versioned under `prompts/`):

- **Classification prompt** — role framing, explicit category definitions including
  `Out of Scope`, disambiguation rules (including #4 Okta/SSO), the exact output schema, a
  calibrated confidence rubric, one-shot example.
- **Enrichment prompt** — focused entity-extraction instruction: core issue (1 sentence),
  identifiers array, urgency signal. Its own schema and example.
- **Summary** — templated (no LLM call): built deterministically in `src/summary.*` from the
  merged structured fields (category, queue, core_issue, identifiers, escalation). Free,
  instant, fully consistent, and removes a failure point. Unit-tested alongside triage.

The two LLM calls (classification, enrichment): enforce JSON via Gemini `responseSchema` +
`responseMimeType:
application/json`, temperature=0. Document each prompt's rationale + tradeoffs + "with more
time" (few-shot per category, eval set, confidence calibration) in its `rationale.md`.

## Repository structure (target)

```
aspireProj/
├── README.md                     # how to run: Docker n8n, Gemini key, import JSON, tests
├── .claude/
│   ├── CLAUDE.md                  # project conventions + AI-collaboration approach (lean)
│   └── plans/
│       └── implementation-plan.md  # the detailed, version-controlled plan (this doc, project-local)
├── docs/
│   └── writeup.md                # 1–2 page architecture write-up (incl. AI-collaboration section)
├── prompts/                      # per-prompt versioning — start at v1, add v2/v3 as we iterate
│   ├── classification/
│   │   └── v1/{prompt.md, rationale.md}
│   └── enrichment/
│       └── v1/{prompt.md, rationale.md}
│                                 # no summary prompt — summary is templated (deterministic)
├── src/
│   ├── triage.*                  # pure routing/escalation logic (authoritative, tested)
│   ├── summary.*                 # deterministic 2–3 sentence summary from structured fields
│   └── *.test.*                  # unit tests (TDD) covering planted edge cases #3/#4/#5
├── workflow/
│   └── arcvault_triage.json      # exported n8n workflow
└── output/
    └── records.json              # committed triage output; Manual Trigger regenerates 20 records
```

Plus: screenshots folder + optional Loom link for the demo deliverable.

**Prompt versioning:** each prompt is versioned under `prompts/<step>/v<N>/` (for example,
`prompts/classification/v1/` and `prompts/enrichment/v1/`), each with `prompt.md` +
`rationale.md`. Bump a version only when a prompt changes, recording the rationale for the
change. This gives a clear, professional audit trail of prompt evolution that directly feeds
deliverable 4.3.

**Note:** the detailed plan lives at the *project-local* `.claude/plans/implementation-plan.md`
(so it is committed to the repo and visible to the recruiter), not just in the global plans dir.

## Verification (end-to-end)

0. Run the unit tests for `src/triage.*` — all pass, edge cases #3/#4/#5 covered.
1. Start n8n with `docker compose up`; import `arcvault_triage.json`; set `GEMINI_API_KEY` in
   `.env` so the workflow injects it into the Gemini HTTP headers.
2. Trigger the workflow with the 20 seeded messages.
3. Confirm each record produces a complete record: category, priority, confidence,
   entities, routing destination, escalation flag, human summary.
4. Verify the planted edge cases behave correctly: #3 does NOT escalate (delta < $500),
   #4 routes confidently to IT/Security as a Technical Question, #5 escalates (outage keyword),
   and the out-of-scope rows escalate via `unknown_category: Out of Scope`.
5. Confirm `output/records.json` is written for manual runs; if `WEBHOOK_SITE_URL` is set,
   confirm Webhook.site receives the POSTs.
6. Capture screenshots of each node's output for the deliverable.

## Out of scope (intentionally — anti-over-engineering)

No auth, no real volume/queueing infra, no retries/dead-letter beyond a note, no DB. These
are documented in the "production scale" and "Phase 2" sections of the write-up rather than
built — matching the assessment's explicit timebox and "don't over-engineer" guidance.
