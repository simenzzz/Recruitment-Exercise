import { test } from "node:test";
import assert from "node:assert/strict";

import { summarize } from "./summary.js";

const cleanRecord = {
  category: "Bug Report",
  priority: "Medium",
  confidence: 0.9,
  core_issue: "User receives a 403 error when logging in",
  identifiers: ["INV-8821", "jsmith"],
  queue: "Engineering",
  escalated: false,
  escalation_reasons: [],
};

const escalatedRecord = {
  category: "Billing Issue",
  priority: "High",
  confidence: 0.5,
  core_issue: "Customer was double-billed and the portal is unreachable",
  identifiers: ["INV-9001"],
  queue: "Escalation",
  escalated: true,
  escalation_reasons: ["low_confidence: 0.5 < 0.7", "billing_delta_over_500: $1020"],
};

test("returns a string mentioning category, queue and core_issue", () => {
  const out = summarize(cleanRecord);
  assert.equal(typeof out, "string");
  assert.ok(out.includes("Bug Report"));
  assert.ok(out.includes("Engineering"));
  assert.ok(out.includes(cleanRecord.core_issue));
});

test("escalated record mentions human review and the escalation reasons", () => {
  const out = summarize(escalatedRecord);
  assert.ok(out.includes("human review"));
  assert.ok(out.includes("Escalation"));
  for (const reason of escalatedRecord.escalation_reasons) {
    assert.ok(out.includes(reason), `missing reason: ${reason}`);
  }
});

test("non-escalated record does NOT mention human review", () => {
  assert.ok(!summarize(cleanRecord).includes("human review"));
});

test("all identifiers appear in the output", () => {
  const out = summarize(cleanRecord);
  for (const id of cleanRecord.identifiers) {
    assert.ok(out.includes(id), `missing identifier: ${id}`);
  }
});

test("a clean record produces 2-3 sentences", () => {
  // dot-free identifiers + dot-free core_issue → period count == sentence count
  const out = summarize(cleanRecord);
  const periods = (out.match(/[.!?]/g) ?? []).length;
  assert.ok(periods >= 2 && periods <= 3, `expected 2-3 sentences, got ${periods}: ${out}`);
});

test("omits the context sentence when there are no identifiers and no escalation", () => {
  const minimal = {
    category: "Feature Request",
    priority: "Low",
    core_issue: "Wants a bulk export feature",
    queue: "Product",
    escalated: false,
  };
  const out = summarize(minimal);
  const periods = (out.match(/[.!?]/g) ?? []).length;
  assert.equal(periods, 2, `expected 2 sentences, got: ${out}`);
  assert.ok(!out.includes("Relevant identifiers"));
});

test("core_issue already ending in punctuation is not double-punctuated", () => {
  const out = summarize({ ...cleanRecord, core_issue: "Login is broken!" });
  assert.ok(out.includes("Issue: Login is broken!"));
  assert.ok(!out.includes("broken!."));
});

test("treats missing identifiers / escalation_reasons as empty", () => {
  const out = summarize({
    category: "Technical Question",
    priority: "Low",
    core_issue: "Asking about SSO",
    queue: "IT/Security",
    escalated: false,
  });
  assert.ok(out.includes("Technical Question"));
  assert.ok(!out.includes("Relevant identifiers"));
});

test("summarize does not mutate its input", () => {
  const snapshot = JSON.stringify(escalatedRecord);
  summarize(escalatedRecord);
  assert.equal(JSON.stringify(escalatedRecord), snapshot);
});

test("summarize throws TypeError on invalid input", () => {
  assert.throws(() => summarize(null), TypeError);
  assert.throws(() => summarize(undefined), TypeError);
  assert.throws(() => summarize("nope"), TypeError);
  assert.throws(() => summarize(42), TypeError);
});

test("summarize throws when a required string field is missing", () => {
  // No "undefined" should ever leak into a human-facing summary.
  const base = {
    category: "Bug Report",
    priority: "Low",
    core_issue: "Login fails",
    queue: "Engineering",
    escalated: false,
  };
  for (const field of ["category", "priority", "core_issue", "queue"]) {
    const broken = { ...base };
    delete broken[field];
    assert.throws(() => summarize(broken), TypeError, `missing ${field}`);
  }
});
