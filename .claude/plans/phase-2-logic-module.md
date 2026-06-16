# Phase 2 — Logic Module (cold-start-ready roadmap)

> **Read this first.** This file is self-contained: a fresh agent with no prior context can
> execute Phase 2 from it alone. For full project background see
> `.claude/plans/implementation-plan.md` and `.claude/CLAUDE.md`.

## Project context (1 paragraph)

`aspireProj` is a take-home for the Valsoft AI Engineer role: an AI intake & triage pipeline
for a synthetic company "ArcVault". Inbound customer messages are classified + enriched by an
LLM (Gemini 2.5 Flash), then **routed and escalated by deterministic, tested code**, and
written out as structured JSON. n8n orchestrates the full workflow (later phase). Phase 2
builds *only* the deterministic logic module + its unit tests — the engineering-signal piece
that keeps safety-critical routing/escalation out of the (poorly calibrated) LLM.

## Settled decisions — DO NOT re-litigate

- **Language:** JavaScript (ESM `import`/`export`).
- **Test runner:** Node built-in `node:test` + `node:assert/strict`. No third-party deps.
- **Confidence threshold:** `0.70`, strict `<` (exactly 0.70 does NOT escalate).
- **Billing rule:** two deterministic Billing Issue checks, both strict `>`: a multi-amount
  spread `(maxAmount - minAmount) > $500`, or a single stated amount `> $500`. (Sample #3:
  $1,240 vs $980 = $260 → no escalation; a lone "$600" overcharge does escalate.)
- **Outage triggers:** include the deliberate extension `"multiple users affected"` alongside
  `"outage"` and `"down for all users"`.
- **Style:** pure functions, immutable (never mutate inputs), validate at boundaries (throw on
  bad input), no hardcoded magic values (use the exported constants).

## Files to create

- `package.json` — minimal: `{ "type": "module", "scripts": { "test": "node --test" } }`.
  Required so ESM `import` works with `node:test`. No runtime dependencies.
- `src/triage.js` — routing + escalation logic, helpers, exported constants.
- `src/triage.test.js` — unit tests, written **FIRST** (RED before GREEN).
- `src/summary.js` — templated summary builder.
- `src/summary.test.js` — unit tests, written **FIRST**.
- Delete `src/.gitkeep` once the real source files exist.

## `src/triage.js` — contract

Exported constants:
- `CONFIDENCE_THRESHOLD = 0.7`
- `BILLING_DELTA_THRESHOLD = 500`
- `BILLING_AMOUNT_THRESHOLD = 500`
- `ESCALATION_QUEUE = "Escalation"`
- `ROUTING = {`
  `  "Bug Report": "Engineering",`
  `  "Incident/Outage": "Engineering",`
  `  "Billing Issue": "Billing",`
  `  "Feature Request": "Product",`
  `  "Technical Question": "IT/Security"`
  `}`
- `OUTAGE_PATTERNS = [/\boutage\b/i, /down for all users/i, /multiple users affected/i]`

`extractDollarAmounts(text) -> number[]`
- Regex `/\$\s?([\d,]+(?:\.\d{1,2})?)/g`; strip commas; `parseFloat`; drop non-finite values.

`triage(item) -> { queue, standard_queue, escalated, escalation_reasons }`
- Input: `item = { category: string, priority: string, confidence: number, message: string }`.
- **Validate:** `item` is a non-null object; `category` is a string; `confidence` is a number
  and not `NaN`. Throw `TypeError` otherwise. `message` defaults to `""` if absent.
- **Pure:** never mutate `item`.
- `standard_queue = ROUTING[category] ?? null`.
- Build `escalation_reasons` (push each that applies, in this order):
  1. `confidence < CONFIDENCE_THRESHOLD` → `` `low_confidence: ${confidence} < ${CONFIDENCE_THRESHOLD}` ``
  2. `standard_queue === null` → `` `unknown_category: ${category}` ``
  3. for each `OUTAGE_PATTERNS` match in `message` → `` `outage_signal: "${matchedText}"` ``
  4. `category === "Billing Issue"` AND `extractDollarAmounts(message).length >= 2` AND
     `(max - min) > BILLING_DELTA_THRESHOLD` → `` `billing_delta_over_${BILLING_DELTA_THRESHOLD}: $${delta}` ``
  5. `category === "Billing Issue"` AND exactly one extracted amount AND
     `amount > BILLING_AMOUNT_THRESHOLD` → `` `billing_amount_over_${BILLING_AMOUNT_THRESHOLD}: $${amount}` ``
- `escalated = escalation_reasons.length > 0`.
- `queue = escalated ? ESCALATION_QUEUE : standard_queue`.
- Return `{ queue, standard_queue, escalated, escalation_reasons }`.

## `src/summary.js` — contract

`summarize(record) -> string` — 2–3 sentences, pure.
- **Validate:** `record` is a non-null object; throw `TypeError` otherwise.
- Fields used: `category, priority, confidence, core_issue, identifiers[], queue, escalated,
  escalation_reasons[]` (treat missing `identifiers`/`escalation_reasons` as `[]`).
- Sentence 1 (routing):
  - escalated → `` `${category} (${priority} priority) flagged for human review and routed to the ${queue} queue.` ``
  - else → `` `${category} (${priority} priority) routed to the ${queue} queue.` ``
- Sentence 2 (issue): `` `Issue: ${core_issue}` `` — ensure exactly one trailing period
  (helper: append `.` only if it doesn't already end in `.`/`!`/`?`).
- Sentence 3 (optional context): build from the parts that exist and join with `". "`:
  - if `identifiers.length` → `` `Relevant identifiers: ${identifiers.join(", ")}` ``
  - if `escalated && escalation_reasons.length` → `` `Escalation: ${escalation_reasons.join("; ")}` ``
  - omit sentence 3 entirely if both parts are empty.
- Return all sentences joined with a single space.

## Tests — write FIRST → run (RED) → implement → run (GREEN)

`src/triage.test.js`:
- Routing: each of the 5 categories maps to its queue with `escalated === false` (use high
  confidence ~0.95 and a neutral message).
- Low confidence (e.g. 0.55) → escalated, `queue === ESCALATION_QUEUE`, reason includes
  `low_confidence`, `standard_queue` still set.
- Boundary: `confidence === 0.70` → NOT escalated.
- Outage: each of the 3 phrases ("There is an outage", "down for all users",
  "Multiple users affected") → escalated with an `outage_signal` reason.
- Billing delta > 500 (e.g. $2,000 vs $980) → escalated with `billing_delta` reason.
- Billing delta `=== 500` ($1,480 vs $980) and under → NOT escalated.
- Single Billing Issue amount > 500 (e.g. $600) → escalated with `billing_amount` reason.
- Single Billing Issue amount `=== 500` or under → NOT escalated.
- Billing rule gated: same big amounts under a non-Billing category → NOT escalated.
- Unknown category → escalated, `standard_queue === null`, reason `unknown_category`.
- The 5 planted samples (use realistic messages):
  - #1 Hi, I tried logging in this morning and keep getting a 403 error. My account is arcvault.io/user/jsmith. This started after your update last Tuesday - not escalated.
  - #2 bulk export, Feature Request, conf 0.95 → Product, not escalated.
  - #3 invoice $1,240 vs $980, Billing Issue, conf 0.9 → Billing, **NOT** escalated.
  - #4 Okta/SSO, Technical Question, conf 0.55 → escalated to fallback.
  - #5 dashboard down + "Multiple users affected", Incident/Outage, conf 0.9 → escalated,
    `standard_queue === "Engineering"`.
- Immutability: input object unchanged after `triage(input)` (compare `JSON.stringify`).
- Invalid input: `triage(null)`, non-number confidence, non-string category all `throw`.
- `extractDollarAmounts`: commas/decimals/suffixes parsed; empty when no amounts.
- Exported constants have the expected values.

`src/summary.test.js`:
- Returns a string; contains `category`, `queue`, and `core_issue`.
- Escalated record → string mentions "human review".
- Identifiers present → all appear in the output.
- Input record not mutated.
- 2–3 sentences for a clean record (use dot-free identifiers like `"INV-8821"` to keep
  sentence-counting unambiguous).

## Run / verify

- `npm test` (→ `node --test`). All tests green.
- This phase touches **no** n8n, **no** Gemini/network, **no** Docker.

## After GREEN — mandatory review (workspace rule)

- Run the `everything-claude-code:code-reviewer` agent for general quality.
- `security-reviewer` is **not** required: this is a pure, dependency-free module with no
  auth, user-input boundary, endpoint, or secret surface. (Stated explicitly to satisfy the
  workspace review rule.)
- Fix every CRITICAL/HIGH finding before declaring Phase 2 done.
- Then **stop for user review** before Phase 3 (n8n workflow + Gemini wiring).

## Definition of done (Phase 2)

- [ ] `package.json` with ESM + test script
- [ ] `src/triage.js` + passing `src/triage.test.js`
- [ ] `src/summary.js` + passing `src/summary.test.js`
- [ ] `src/.gitkeep` removed
- [ ] `npm test` green
- [ ] code-reviewer pass, findings addressed
