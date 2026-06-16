/**
 * ArcVault — deterministic routing + escalation logic.
 *
 * This module is the authoritative, unit-tested source of truth for the
 * safety-critical decisions (routing + escalation). The LLM handles fuzzy
 * classification; everything here is pure, deterministic, and auditable.
 *
 * Pure functions only — inputs are never mutated. LLM output is treated as
 * untrusted external data and validated at the boundary (we throw on bad
 * input rather than silently coercing).
 */

/** Self-reported confidence below this (strict <) escalates for human review. */
export const CONFIDENCE_THRESHOLD = 0.7;

// The two billing thresholds are intentionally distinct constants (two different
// rules) that deliberately share the assessment's single "$500" figure. Keeping
// them separate documents the two rules; the constants test + the dataset's
// deep-equality on the reason strings catch any accidental divergence.

/** Billing escalates when the spread between two amounts exceeds this (strict >). */
export const BILLING_DELTA_THRESHOLD = 500;

/** Billing escalates when a single stated amount exceeds this (strict >). */
export const BILLING_AMOUNT_THRESHOLD = 500;

/** Queue used for every escalated record, regardless of category. */
export const ESCALATION_QUEUE = "Escalation";

/** Maps a classification category to its standard destination queue. */
export const ROUTING = {
  "Bug Report": "Engineering",
  "Incident/Outage": "Engineering",
  "Billing Issue": "Billing",
  "Feature Request": "Product",
  "Technical Question": "IT/Security",
};

/**
 * Phrases that force escalation regardless of model confidence. Deliberately
 * narrow (precision over recall): they fail safe but will not catch every
 * paraphrase — documented as a known limitation in docs/writeup.md.
 */
export const OUTAGE_PATTERNS = [
  /\boutage\b/i,
  /down for all users/i,
  /multiple users affected/i,
];

// Anchored on a leading "$" (USD only) — non-USD amounts and bare numbers
// ("600 dollars") are intentionally NOT extracted (documented limitation). The
// comma group is deliberately lenient: it can match malformed groupings like
// "$1,2,3", but that only feeds a max−min comparison and a `> threshold` test,
// so over-permissive parsing fails safe toward escalation.
const DOLLAR_AMOUNT = /\$\s?([\d,]+(?:\.\d{1,2})?)/g;

/**
 * Extracts USD dollar amounts from free text.
 * @param {string} text
 * @returns {number[]} parsed amounts in order of appearance (non-finite dropped).
 */
export function extractDollarAmounts(text) {
  if (typeof text !== "string") return [];
  const amounts = [];
  for (const match of text.matchAll(DOLLAR_AMOUNT)) {
    const value = parseFloat(match[1].replace(/,/g, ""));
    if (Number.isFinite(value)) amounts.push(value);
  }
  return amounts;
}

/** Formats a USD amount for reason strings, avoiding float artifacts on decimals. */
function formatUsd(amount) {
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
}

/**
 * Computes the billing escalation reason for a message, if any.
 * Two-amount delta rule takes precedence; a single large amount is the
 * fail-safe fallback (a stated overcharge with no comparison figure).
 * @param {string} message
 * @returns {string|null}
 */
function billingReason(message) {
  const amounts = extractDollarAmounts(message);
  if (amounts.length >= 2) {
    const delta = Math.max(...amounts) - Math.min(...amounts);
    if (delta > BILLING_DELTA_THRESHOLD) {
      return `billing_delta_over_${BILLING_DELTA_THRESHOLD}: $${formatUsd(delta)}`;
    }
  } else if (amounts.length === 1 && amounts[0] > BILLING_AMOUNT_THRESHOLD) {
    return `billing_amount_over_${BILLING_AMOUNT_THRESHOLD}: $${formatUsd(amounts[0])}`;
  }
  return null;
}

/**
 * Routes and (where warranted) escalates a classified intake item.
 *
 * @param {{category: string, priority?: string, confidence: number, message?: string}} item
 *   The merged classification result. `message` defaults to "" when absent.
 *   `priority` is accepted for shape parity with the record but does not affect
 *   routing or escalation (it is carried through by the caller, not used here).
 * @returns {{queue: string|null, standard_queue: string|null, escalated: boolean, escalation_reasons: string[]}}
 * @throws {TypeError} when `item` is not an object, `category` is not a string,
 *   or `confidence` is not a (non-NaN) number.
 */
export function triage(item) {
  if (item === null || typeof item !== "object" || Array.isArray(item)) {
    throw new TypeError("triage: item must be a non-null object");
  }
  const { category, confidence } = item;
  if (typeof category !== "string") {
    throw new TypeError("triage: item.category must be a string");
  }
  if (typeof confidence !== "number" || Number.isNaN(confidence)) {
    throw new TypeError("triage: item.confidence must be a number");
  }
  const message = item.message ?? "";

  const standard_queue = ROUTING[category] ?? null;
  const escalation_reasons = [];

  // 1. Low confidence — the soft signal.
  if (confidence < CONFIDENCE_THRESHOLD) {
    escalation_reasons.push(
      `low_confidence: ${confidence} < ${CONFIDENCE_THRESHOLD}`,
    );
  }

  // 2. Unrecognised category — fail safe to a human.
  if (standard_queue === null) {
    escalation_reasons.push(`unknown_category: ${category}`);
  }

  // 3. Outage signals — checked for any category.
  for (const pattern of OUTAGE_PATTERNS) {
    const match = message.match(pattern);
    if (match) escalation_reasons.push(`outage_signal: "${match[0]}"`);
  }

  // 4. Billing escalation — only for Billing Issue.
  if (category === "Billing Issue") {
    const reason = billingReason(message);
    if (reason) escalation_reasons.push(reason);
  }

  const escalated = escalation_reasons.length > 0;
  return {
    queue: escalated ? ESCALATION_QUEUE : standard_queue,
    standard_queue,
    escalated,
    escalation_reasons,
  };
}
