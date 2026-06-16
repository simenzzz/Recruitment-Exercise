import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  triage,
  extractDollarAmounts,
  CONFIDENCE_THRESHOLD,
  BILLING_DELTA_THRESHOLD,
  BILLING_AMOUNT_THRESHOLD,
  ESCALATION_QUEUE,
  ROUTING,
  OUTAGE_PATTERNS,
} from "./triage.js";

const HIGH_CONFIDENCE = 0.95;
const NEUTRAL = "A routine message with no special signals.";

// --- Exported constants ----------------------------------------------------

test("exported constants have the expected values", () => {
  assert.equal(CONFIDENCE_THRESHOLD, 0.7);
  assert.equal(BILLING_DELTA_THRESHOLD, 500);
  assert.equal(BILLING_AMOUNT_THRESHOLD, 500);
  assert.equal(ESCALATION_QUEUE, "Escalation");
  assert.deepEqual(ROUTING, {
    "Bug Report": "Engineering",
    "Incident/Outage": "Engineering",
    "Billing Issue": "Billing",
    "Feature Request": "Product",
    "Technical Question": "IT/Security",
  });
  assert.equal(OUTAGE_PATTERNS.length, 3);
  assert.ok(OUTAGE_PATTERNS.every((p) => p instanceof RegExp));
});

// --- Routing (happy path) ---------------------------------------------------

test("each category routes to its queue and does not escalate", () => {
  const cases = [
    ["Bug Report", "Engineering"],
    ["Incident/Outage", "Engineering"],
    ["Billing Issue", "Billing"],
    ["Feature Request", "Product"],
    ["Technical Question", "IT/Security"],
  ];
  for (const [category, queue] of cases) {
    const result = triage({
      category,
      priority: "Low",
      confidence: HIGH_CONFIDENCE,
      message: NEUTRAL,
    });
    assert.equal(result.escalated, false, `${category} should not escalate`);
    assert.equal(result.queue, queue);
    assert.equal(result.standard_queue, queue);
    assert.deepEqual(result.escalation_reasons, []);
  }
});

// --- Low confidence ---------------------------------------------------------

test("low confidence escalates to the Escalation queue but keeps standard_queue", () => {
  const result = triage({
    category: "Technical Question",
    priority: "Low",
    confidence: 0.55,
    message: NEUTRAL,
  });
  assert.equal(result.escalated, true);
  assert.equal(result.queue, ESCALATION_QUEUE);
  assert.equal(result.standard_queue, "IT/Security");
  assert.deepEqual(result.escalation_reasons, ["low_confidence: 0.55 < 0.7"]);
});

test("confidence exactly at the threshold (0.70) does NOT escalate", () => {
  const result = triage({
    category: "Bug Report",
    priority: "Low",
    confidence: 0.7,
    message: NEUTRAL,
  });
  assert.equal(result.escalated, false);
  assert.equal(result.queue, "Engineering");
});

// --- Outage patterns --------------------------------------------------------

test("each outage phrase escalates with an outage_signal reason", () => {
  const cases = [
    ["There is an outage right now.", 'outage_signal: "outage"'],
    ["The portal is down for all users.", 'outage_signal: "down for all users"'],
    ["Multiple users affected by this.", 'outage_signal: "Multiple users affected"'],
  ];
  for (const [message, reason] of cases) {
    const result = triage({
      category: "Incident/Outage",
      priority: "High",
      confidence: HIGH_CONFIDENCE,
      message,
    });
    assert.equal(result.escalated, true, `"${message}" should escalate`);
    assert.equal(result.queue, ESCALATION_QUEUE);
    assert.deepEqual(result.escalation_reasons, [reason]);
  }
});

test("multiple distinct outage phrases collect in pattern order", () => {
  const result = triage({
    category: "Incident/Outage",
    priority: "High",
    confidence: HIGH_CONFIDENCE,
    message: "There is an outage and multiple users affected.",
  });
  assert.deepEqual(result.escalation_reasons, [
    'outage_signal: "outage"',
    'outage_signal: "multiple users affected"',
  ]);
});

test("outage matching is independent of category (fires for any category)", () => {
  const result = triage({
    category: "Technical Question",
    priority: "Low",
    confidence: HIGH_CONFIDENCE,
    message: "Curious what caused the outage last week?",
  });
  assert.equal(result.escalated, true);
  assert.deepEqual(result.escalation_reasons, ['outage_signal: "outage"']);
});

// --- Billing: two-amount delta rule -----------------------------------------

test("billing delta over $500 escalates", () => {
  const result = triage({
    category: "Billing Issue",
    priority: "High",
    confidence: HIGH_CONFIDENCE,
    message: "You billed $2,000 but our rate is $980.",
  });
  assert.equal(result.escalated, true);
  assert.deepEqual(result.escalation_reasons, ["billing_delta_over_500: $1020"]);
});

test("billing delta exactly $500 does NOT escalate (strict >)", () => {
  const result = triage({
    category: "Billing Issue",
    priority: "Medium",
    confidence: HIGH_CONFIDENCE,
    message: "Charged $1,480 vs the $980 we agreed.",
  });
  assert.equal(result.escalated, false);
  assert.equal(result.queue, "Billing");
});

test("billing delta under $500 does NOT escalate (planted sample #3)", () => {
  const result = triage({
    category: "Billing Issue",
    priority: "Medium",
    confidence: 0.9,
    message: "Invoice #8821 shows $1,240 but our contract rate is $980/month.",
  });
  assert.equal(result.escalated, false);
  assert.equal(result.queue, "Billing");
  assert.deepEqual(result.escalation_reasons, []);
});

test("billing delta rule is gated to Billing Issue (big amounts elsewhere are ignored)", () => {
  const result = triage({
    category: "Bug Report",
    priority: "Low",
    confidence: HIGH_CONFIDENCE,
    message: "This bug cost us $5,000 in lost time vs the $100 it should have.",
  });
  assert.equal(result.escalated, false);
  assert.equal(result.queue, "Engineering");
});

test("three amounts use max - min for the delta", () => {
  const result = triage({
    category: "Billing Issue",
    priority: "High",
    confidence: HIGH_CONFIDENCE,
    message: "Invoice lists $1,200, $800, and $2,000.",
  });
  assert.equal(result.escalated, true);
  assert.deepEqual(result.escalation_reasons, ["billing_delta_over_500: $1200"]);
});

// --- Billing: amended single-amount rule ------------------------------------

test("single billing amount over $500 escalates (amended rule)", () => {
  const result = triage({
    category: "Billing Issue",
    priority: "Medium",
    confidence: 0.9,
    message: "You overcharged me $600 this cycle.",
  });
  assert.equal(result.escalated, true);
  assert.deepEqual(result.escalation_reasons, ["billing_amount_over_500: $600"]);
});

test("single billing amount at/under $500 does NOT escalate", () => {
  const result = triage({
    category: "Billing Issue",
    priority: "Low",
    confidence: 0.9,
    message: "I was charged a $49 late fee.",
  });
  assert.equal(result.escalated, false);
  assert.equal(result.queue, "Billing");

  const atThreshold = triage({
    category: "Billing Issue",
    priority: "Low",
    confidence: 0.9,
    message: "A $500 charge appeared.",
  });
  assert.equal(atThreshold.escalated, false, "$500 exactly is not > 500");
});

test("single-amount rule is gated to Billing Issue", () => {
  const result = triage({
    category: "Technical Question",
    priority: "Low",
    confidence: HIGH_CONFIDENCE,
    message: "Our plan is $980/month — is SSO included?",
  });
  assert.equal(result.escalated, false);
  assert.equal(result.queue, "IT/Security");
});

// --- Unknown / drifted category ---------------------------------------------

test("unknown category escalates with a null standard_queue", () => {
  const result = triage({
    category: "Sales Inquiry",
    priority: "Low",
    confidence: HIGH_CONFIDENCE,
    message: NEUTRAL,
  });
  assert.equal(result.escalated, true);
  assert.equal(result.standard_queue, null);
  assert.equal(result.queue, ESCALATION_QUEUE);
  assert.deepEqual(result.escalation_reasons, ["unknown_category: Sales Inquiry"]);
});

test("category casing/whitespace drift falls through to unknown_category (safe failure)", () => {
  for (const category of ["Incident", "billing issue", "Billing Issue "]) {
    const result = triage({
      category,
      priority: "High",
      confidence: HIGH_CONFIDENCE,
      message: "Webhook stopped firing.",
    });
    assert.equal(result.escalated, true, `"${category}" should escalate`);
    assert.equal(result.standard_queue, null);
    assert.deepEqual(result.escalation_reasons, [`unknown_category: ${category}`]);
  }
});

// --- Out-of-scope (abstention) ----------------------------------------------

test("out-of-scope sentinel category escalates via low_confidence + unknown_category", () => {
  // Genuinely category-less inbound (spam, pre-sales). The ground-truth disposition
  // is "abstain" → triage routes to a human via the unknown_category safety net.
  const result = triage({
    category: "Out of Scope",
    priority: "Low",
    confidence: 0.2,
    message: "asdkjfh qwop zzzz buy now cheap watches",
  });
  assert.equal(result.escalated, true);
  assert.equal(result.standard_queue, null);
  assert.equal(result.queue, ESCALATION_QUEUE);
  assert.deepEqual(result.escalation_reasons, [
    "low_confidence: 0.2 < 0.7",
    "unknown_category: Out of Scope",
  ]);
});

// --- Compound escalation ----------------------------------------------------

test("compound: low confidence + outage + billing delta collect in contract order", () => {
  const result = triage({
    category: "Billing Issue",
    priority: "High",
    confidence: 0.5,
    message: "Double-billed $2,000 vs $980 and the portal is down for all users.",
  });
  assert.equal(result.escalated, true);
  assert.deepEqual(result.escalation_reasons, [
    "low_confidence: 0.5 < 0.7",
    'outage_signal: "down for all users"',
    "billing_delta_over_500: $1020",
  ]);
});

// --- Immutability -----------------------------------------------------------

test("triage does not mutate its input", () => {
  const input = {
    category: "Billing Issue",
    priority: "High",
    confidence: 0.5,
    message: "Billed $2,000 vs $980, outage in progress.",
  };
  const snapshot = JSON.stringify(input);
  triage(input);
  assert.equal(JSON.stringify(input), snapshot);
});

// --- Input validation -------------------------------------------------------

test("triage throws TypeError on invalid input", () => {
  assert.throws(() => triage(null), TypeError);
  assert.throws(() => triage(undefined), TypeError);
  assert.throws(() => triage("not an object"), TypeError);
  assert.throws(
    () => triage({ category: 123, confidence: 0.9 }),
    TypeError,
    "non-string category",
  );
  assert.throws(
    () => triage({ category: "Bug Report", confidence: "0.9" }),
    TypeError,
    "string confidence",
  );
  assert.throws(
    () => triage({ category: "Bug Report", confidence: NaN }),
    TypeError,
    "NaN confidence",
  );
});

test("message defaults to empty string when absent", () => {
  const result = triage({ category: "Bug Report", confidence: 0.9 });
  assert.equal(result.escalated, false);
  assert.equal(result.queue, "Engineering");
});

// --- extractDollarAmounts ---------------------------------------------------

test("extractDollarAmounts parses commas, decimals and spacing", () => {
  assert.deepEqual(extractDollarAmounts("$1,240 and $980"), [1240, 980]);
  assert.deepEqual(extractDollarAmounts("total $1,234.56"), [1234.56]);
  assert.deepEqual(extractDollarAmounts("$ 500 with a space"), [500]);
  assert.deepEqual(extractDollarAmounts("nothing here"), []);
  assert.deepEqual(extractDollarAmounts(""), []);
});

// --- Dataset-driven (evals/messages.json) -----------------------------------

const datasetUrl = new URL("../evals/messages.json", import.meta.url);
const dataset = JSON.parse(readFileSync(fileURLToPath(datasetUrl), "utf8"));

test("eval dataset has at least 18 rows", () => {
  assert.ok(dataset.messages.length >= 18, `got ${dataset.messages.length}`);
});

for (const row of dataset.messages) {
  test(`dataset #${row.id} (${row.channel}) → expected triage result`, () => {
    const result = triage({
      category: row.classification.category,
      priority: row.classification.priority,
      confidence: row.classification.confidence,
      message: row.raw_message,
    });
    assert.equal(result.escalated, row.expected.escalated);
    assert.equal(result.queue, row.expected.queue);
    assert.deepEqual(result.escalation_reasons, row.expected.escalation_reasons);
  });
}
