# ArcVault Intake & Triage Pipeline — Project Conventions

AI-powered intake & triage pipeline for a synthetic B2B company ("ArcVault"). Ingests
unstructured customer requests, then classifies, enriches, routes, and escalates them.
Built for the Valsoft AI Engineer take-home assessment.

## Stack

- **Orchestration:** n8n (self-hosted via Docker)
- **LLM:** Google Gemini 2.5 Flash (free tier, native `responseSchema` for guaranteed JSON)
- **Logic:** small pure module (`src/`) for deterministic routing + escalation, unit-tested
- **Output sinks:** JSON file (source of truth) + Webhook.site POST (downstream-system sim)

## Architecture principles

- **LLM for fuzzy work, deterministic code for safety-critical decisions.** Classification is
  the LLM's job; routing and escalation are deterministic, tested rules. LLM self-reported
  confidence is treated as a *soft* signal only — it is poorly calibrated.
- **Classification and enrichment are two separate, independent LLM calls** run in parallel on
  the raw message — NOT a single combined call and NOT chained. This isolates failures, keeps
  each prompt focused, and prevents a misclassification from compounding into bad extraction.
- **The deterministic logic lives in `src/` (authoritative, tested)** and is *mirrored* into
  the n8n Code node (n8n Code nodes can't import local files without extra config).

## Conventions

- **Immutability:** never mutate inputs; pure functions return new objects.
- **Small, focused files:** 200–400 lines typical; extract utilities.
- **Errors:** validate at boundaries (LLM responses are untrusted external data — validate
  against the schema, fail fast with clear messages).
- **No secrets in code:** the Gemini API key is supplied via the `GEMINI_API_KEY` env var only.
- **Prompts are versioned** under `prompts/<step>/v<N>/` with `prompt.md` + `rationale.md`.
  Bump a version only when a prompt changes; record why in `rationale.md`.

## Repo layout

See `.claude/plans/implementation-plan.md` for the full plan and `README.md` for how to run.

## AI-collaboration note

This project was built with AI assistance. Human design decisions that overrode AI
suggestions are recorded in `docs/writeup.md` — notably the correction from a single combined
classification+enrichment call to two separate independent calls.
