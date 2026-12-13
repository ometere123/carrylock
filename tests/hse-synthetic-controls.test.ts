import assert from "node:assert/strict";
import { test } from "node:test";
import { reconcile } from "../src/lib/engine";
import type { Event, ReviewInput } from "../src/lib/types";

const aliasQuote = "The west blend mixer remains isolated.";
const firstNote = "Maintenance carryover.\n" + aliasQuote;
const aliasInput: ReviewInput = {
  shifts: [
    { id: "a", label: "Outgoing", notes: firstNote },
    { id: "b", label: "Incoming", notes: "Twenty drums packaged." },
  ],
  equipment: [{ id: "MX-734", aliases: ["west blend mixer"], permitIds: [] }],
  register: [],
  action: { description: "Review mixer return", equipmentIds: ["MX-734"], permitIds: [] },
};
const isolation: Event = {
  shiftId: "a", equipmentId: "WEST BLEND MIXER", type: "ISOLATION",
  permitId: null, status: "ACTIVE", quote: aliasQuote, confidence: "HIGH", followUp: null,
};

test("HSE-derived handover omission preserves alias-grounded isolation and raw source offsets", () => {
  const review = reconcile(aliasInput, [isolation]);
  assert.equal(review.verdict, "HOLD");
  assert.equal(review.obligations[0].state, "OPEN");
  assert.ok(review.findings.some(finding => finding.code === "OMITTED_FROM_HANDOVER"));
  const [event] = review.events;
  assert.equal(event.equipmentId, "MX-734");
  assert.equal(event.evidence.line, 2);
  assert.equal(firstNote.slice(event.evidence.start, event.evidence.end), aliasQuote);
});

test("an alias mapped to two equipment records remains unresolved", () => {
  const quote = "The wash pump remains isolated.";
  const input: ReviewInput = {
    ...aliasInput,
    shifts: [{ ...aliasInput.shifts[0], notes: quote }, aliasInput.shifts[1]],
    equipment: ["WP-210", "WP-211"].map(id => ({ id, aliases: ["wash pump"], permitIds: [] })),
    action: { description: "Review wash pump return", equipmentIds: ["WP-210"], permitIds: [] },
  };
  const review = reconcile(input, [{ ...isolation, equipmentId: "wash pump", quote }]);
  assert.equal(review.verdict, "REVIEW_REQUIRED");
  assert.equal(review.events.length, 0);
  assert.ok(review.findings.some(finding => finding.code === "EVIDENCE_REJECTED"));
});
