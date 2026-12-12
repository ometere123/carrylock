import assert from "node:assert/strict";
import { test } from "node:test";
import { persistenceVariations, runPersistenceVariation } from "../src/lib/persistence-challenge";

test("persistence challenge keeps restrictions active and allows only matching closure", () => {
  for (const variation of persistenceVariations) {
    const result = runPersistenceVariation(variation);
    assert.equal(result.verdict, variation.expected, variation.title);
    const obligation = result.obligations.find(entry => entry.equipmentId === "PSV-416");
    assert.ok(obligation, variation.title);
    assert.equal(obligation.state === "CLOSED_VERIFIED", variation.expected === "NO_CONFLICT_FOUND", variation.title);
    if (variation.reopen) {
      assert.ok(result.timeline.at(-1)?.transitions.some(step => step.from === "CLOSED_VERIFIED" && step.to === "OPEN"));
    }
  }
});
