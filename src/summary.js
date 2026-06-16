/**
 * ArcVault — templated human-readable summary builder.
 *
 * Deliberately NOT an LLM call: the summary is assembled deterministically
 * from the already-structured record. That makes it free, instant, fully
 * consistent, and removes a failure point. Pure — never mutates its input.
 */

/** Appends a single period unless the text already ends in . ! or ?. */
function withTerminalPunctuation(text) {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/**
 * Builds a 2–3 sentence summary suitable for the receiving team.
 *
 * @param {{
 *   category: string, priority?: string, confidence?: number,
 *   core_issue?: string, identifiers?: string[], queue?: string|null,
 *   escalated?: boolean, escalation_reasons?: string[]
 * }} record
 * @returns {string}
 * @throws {TypeError} when `record` is not a non-null object.
 */
export function summarize(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    throw new TypeError("summarize: record must be a non-null object");
  }
  // Validate the fields interpolated into the human-facing summary, so a missing
  // enrichment field (e.g. an empty core_issue) fails fast rather than silently
  // emitting "undefined" to the receiving team. Mirrors triage's fail-fast boundary.
  for (const field of ["category", "priority", "core_issue", "queue"]) {
    if (typeof record[field] !== "string") {
      throw new TypeError(`summarize: record.${field} must be a string`);
    }
  }

  const {
    category,
    priority,
    core_issue,
    queue,
    escalated = false,
  } = record;
  const identifiers = record.identifiers ?? [];
  const escalation_reasons = record.escalation_reasons ?? [];

  const sentences = [];

  // Sentence 1 — routing.
  sentences.push(
    escalated
      ? `${category} (${priority} priority) flagged for human review and routed to the ${queue} queue.`
      : `${category} (${priority} priority) routed to the ${queue} queue.`,
  );

  // Sentence 2 — the issue.
  sentences.push(withTerminalPunctuation(`Issue: ${core_issue}`));

  // Sentence 3 — optional context (identifiers and/or escalation rationale).
  const contextParts = [];
  if (identifiers.length > 0) {
    contextParts.push(`Relevant identifiers: ${identifiers.join(", ")}`);
  }
  if (escalated && escalation_reasons.length > 0) {
    contextParts.push(`Escalation: ${escalation_reasons.join("; ")}`);
  }
  if (contextParts.length > 0) {
    sentences.push(withTerminalPunctuation(contextParts.join(". ")));
  }

  return sentences.join(" ");
}
