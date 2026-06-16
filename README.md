# ArcVault Intake & Triage Pipeline

An AI-powered intake & triage pipeline for a synthetic B2B software company ("ArcVault").
It ingests unstructured customer requests (email, web form, support portal) and automatically
**classifies**, **enriches**, **routes**, and (where needed) **escalates** them.

Built for the Valsoft AI Engineer take-home assessment.

## How it works

```
Inbound message
   ├─ Gemini call: classification  → category, priority, confidence   (parallel,
   └─ Gemini call: enrichment      → core issue, identifiers, urgency   independent)
            │
            ▼
   Deterministic routing + escalation  (tested logic in src/)
            │
            ▼
   Structured JSON record (+ templated human summary)
            │
            └─► JSON file · Webhook.site (downstream sim)
```

- **LLM (Gemini 2.5 Flash)** handles the fuzzy work (classification, extraction).
- **Deterministic, unit-tested code** handles routing and escalation — the safety-critical
  decisions — because LLM self-reported confidence is not well calibrated.
- **n8n** orchestrates the workflow (triggers, parallel LLM calls, routing, output). The complete
  workflow is exported as JSON in `workflow/arcvault_triage.json`, so it can be imported into a
  fresh n8n instance from this repository.

See `docs/writeup.md` for the architecture write-up and `.claude/plans/implementation-plan.md`
for the full implementation plan.

## Demo

The full n8n workflow is exported as JSON at `workflow/arcvault_triage.json` and can be imported
into a fresh n8n instance. The screenshots below show the submitted workflow and the run that
generated `output/records.json`.

### Workflow canvas

![n8n workflow canvas](docs/screenshots/01-workflow-canvas.png)

Full workflow view showing the manual and webhook entry points, parallel Gemini classification
and enrichment branches, merge, deterministic triage, JSON output, and optional Webhook.site
sink.

### Seed inputs

![Seed inputs node](docs/screenshots/02-seed-inputs.png)

Seed Inputs node showing the manual 20-message demo batch and the `source: "manual"` field added
to each item before the Gemini branches.

### Classification schema

![Classification node schema](docs/screenshots/03-classification-schema.png)

Gemini classification request using JSON response mode and a schema-constrained category enum,
including `Out of Scope`.

### Enrichment schema

![Enrichment node schema](docs/screenshots/04-enrichment-schema.png)

Gemini enrichment request showing the schema-constrained extraction fields: `core_issue`,
`identifiers`, and `urgency_signal`.

### Deterministic triage output

![Triage node output](docs/screenshots/05-triage-output.png)

Triage output showing `queue`, `standard_queue`, `escalated`, `escalation_reasons`, and the
generated receiving-team summary.

### Generated records file

![Generated records JSON](docs/screenshots/06-records-json.png)

Committed `output/records.json` generated from the 20-message manual run, including normal
routing, escalation, and `Out of Scope` examples.


## Repository layout

| Path | Purpose |
|------|---------|
| `.claude/CLAUDE.md` | Project conventions + AI-collaboration approach |
| `.claude/plans/implementation-plan.md` | Detailed implementation plan |
| `docs/writeup.md` | Architecture write-up (deliverable 4.4) |
| `prompts/<step>/v<N>/` | Versioned LLM prompts + rationale (deliverable 4.3) |
| `src/` | Pure routing/escalation + summary logic, unit-tested |
| `workflow/arcvault_triage.json` | Exported n8n workflow (deliverable 4.1) |
| `output/records.json` | Committed triage output (deliverable 4.2); the Manual Trigger regenerates it over the full 20-message dataset — see Status for the current committed run |

## Running it

**Run the logic unit tests (no Docker/network needed):**

```bash
npm test          # node --test — verifies routing/escalation + summary (55 tests)
```

**Run the full pipeline in n8n:**

1. **Prerequisites:** Docker and a free [Google Gemini API key](https://aistudio.google.com/apikey).
2. **Start n8n** from the repo root:
   ```bash
   docker compose up
   ```
   n8n comes up at http://localhost:5678. The compose file mounts `./output` into the container
   so the workflow can write `output/records.json` back to the host, and uses a named volume so
   your workflows/credentials persist across restarts. It also sets
   `N8N_RESTRICT_FILE_ACCESS_TO=/data/output` — n8n 2.x sandboxes the *Read/Write Files from Disk*
   node to `~/.n8n-files` by default, so without this the write nodes fail with
   `The file "/data/output/records.json" is not writable`. It also sets
   `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` so the imported workflow can read `GEMINI_API_KEY` and
   `WEBHOOK_SITE_URL` via `{{ $env.* }}` expressions.
   <details><summary>Alternative: plain <code>docker run</code> (no compose)</summary>

   ```bash
   docker run -it --rm -p 5678:5678 \
     -v n8n_data:/home/node/.n8n \
     -v "$(pwd)/output":/data/output \
     -e N8N_RESTRICT_FILE_ACCESS_TO=/data/output \
     -e N8N_BLOCK_ENV_ACCESS_IN_NODE=false \
     --env-file .env \
     n8nio/n8n:2.25.7
   ```
   </details>
3. **Set the Gemini API key** as an env var: `cp .env.example .env`, then paste your key as
   `GEMINI_API_KEY=...`. `docker-compose.yml` passes it to the container, and the **Classify** /
   **Enrich** nodes read it at runtime as `{{ $env.GEMINI_API_KEY }}` (header `x-goog-api-key`) —
   so there's **no credential to create in the UI**. The key lives only in `.env` (gitignored) —
   never in the workflow JSON or the repo. _(Set it before `docker compose up`; if n8n is already
   running, `docker compose down && docker compose up` to pick up the new env.)_
   - _Optional — downstream sink:_ to watch each record land on a mock downstream system, grab a
     free bin URL from [webhook.site](https://webhook.site) (copy the "Your unique URL" shown at
     the top of the page) and supply it as the `WEBHOOK_SITE_URL` **container env var** — either
     in a `.env` file (`cp .env.example .env`, paste the URL, then `docker compose up`) or inline
     (`WEBHOOK_SITE_URL="https://webhook.site/<your-bin>" docker compose up`). It is read from the
     environment, **not** pasted into the n8n node. The **POST to Webhook.site** node reads it at
     runtime and is non-fatal — if it is unset (or the bin is down), the node no-ops and
     `records.json` is still written.
4. **Import the workflow:** *Workflows → Import from File →* `workflow/arcvault_triage.json`.
   No per-node setup needed — the **Classify** / **Enrich** nodes already inject the key from
   `GEMINI_API_KEY` (step 3).
5. **Run** the **Manual Trigger** ("Test workflow"). It seeds the full 20-message dataset (the 5
   assessment samples + 15 curated edge cases), runs the parallel classification + enrichment
   Gemini calls, applies the deterministic triage/escalation + summary, and writes
   **`output/records.json`** (overwriting the committed copy).

### Output behavior

| Run source | Writes `output/records.json` | Posts to Webhook.site |
|------------|-------------------------------|------------------------|
| Manual Trigger | Yes | Yes, if `WEBHOOK_SITE_URL` is set |
| Webhook submission | No | Yes, if `WEBHOOK_SITE_URL` is set |

### Test it with your own message (live webhook)

The **Webhook** node lets you push a single ad-hoc message through the full pipeline instead of
the seeded demo set. (Make sure you've set `GEMINI_API_KEY` per steps 3–4 above first — the
webhook path runs the same Gemini nodes and will fail without it.)

1. **Enable the endpoint.** Toggle the imported workflow **Active** (switch in the top-right of
   the editor). The endpoint is then live at:
   ```
   POST http://localhost:5678/webhook/arcvault-intake
   ```
   _(Prefer not to activate? Open the **Webhook** node, click **Listen for test event**, and use
   `http://localhost:5678/webhook-test/arcvault-intake` instead — it captures one request per
   click.)_

2. **Send your message.** Only `message` is required; the rest are optional:

   ```bash
   curl -X POST http://localhost:5678/webhook/arcvault-intake \
     -H "Content-Type: application/json" \
     -d '{"message":"Our dashboard has been down for all users since 2pm.","channel":"Email"}'
   ```

   | Field | Required | Type | Default | Notes |
   |-------|----------|------|---------|-------|
   | `message` | **yes** | string | — | the customer text to triage; trimmed, capped at 5000 chars |
   | `channel` | no | string | `"Webhook"` | source label (e.g. `Email`, `Web Form`); capped at 64 chars |
   | `id` | no | string/number | `webhook-<timestamp>` | your own reference id; capped at 128 chars |

3. **See the result.** The HTTP response is just a generic acknowledgement — **not** the triaged
   record. The full triaged record (tagged `"source":"webhook"`) is viewable under n8n →
   **Executions**, and — if `WEBHOOK_SITE_URL` is set — POSTed to your webhook.site bin (the
   downstream-system sim). Webhook submissions **do not write to disk**: a `Manual Records Only`
   filter keeps them out of the `output/records.json` write path, so an ad-hoc `POST` can never
   overwrite the committed 20-message demo output from step 5.

> The routing/escalation logic in the workflow's Code node is a verified mirror of the tested
> `src/triage.js` / `src/summary.js` (n8n Code nodes can't import local files). `src/` remains
> the authoritative, unit-tested source of truth.

## Status

Complete and run end-to-end. The logic module + eval dataset (Phases 1–2) and the n8n workflow
with Gemini wiring (Phase 3) are all done. The **Seed Inputs** node seeds the full 20-message
dataset (the 5 assessment samples + 15 curated edge cases); running the **Manual Trigger**
regenerates `output/records.json` for all 20. The currently committed `output/records.json`
contains a 20-message run. The architecture write-up is in `docs/writeup.md`.
