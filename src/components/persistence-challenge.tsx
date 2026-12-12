"use client";

import { useState } from "react";
import { originalPersistenceEvidence, persistenceVariations, reopeningHandover, runPersistenceVariation } from "@/lib/persistence-challenge";

export function PersistenceChallenge() {
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<ReturnType<typeof runPersistenceVariation>>();
  const variation = persistenceVariations[index];
  return <section className="adversarial-card">
    <h2>Obligation Persistence Challenge</h2>
    <p>Change the second handover for PSV-416 and run the deterministic review. Synthetic observations are supplied by the test. Provider calls are disabled.</p>
    <label htmlFor="persistence-variation">Handover variation</label>{" "}
    <select id="persistence-variation" value={index} onChange={event => { setIndex(Number(event.target.value)); setResult(undefined); }}>
      {persistenceVariations.map(({ title }, option) => <option key={title} value={option}>{title}</option>)}
    </select>
    <dl>
      <dt>Original evidence</dt><dd>{originalPersistenceEvidence}</dd>
      <dt>Modified handover</dt><dd>{variation.notes}</dd>
      {variation.reopen && <><dt>Later handover</dt><dd>{reopeningHandover.notes}</dd></>}
      <dt>Register evidence</dt><dd>{variation.records?.map(entry => [entry.id, entry.status, entry.equipmentId, entry.permitId, entry.evidenceRef, entry.role ?? "Unconfirmed"].filter(Boolean).join(" · ")).join("; ") ?? "No record supplied"}</dd>
      <dt>Expected advisory</dt><dd>{variation.expected}</dd>
    </dl>
    <button className="button" type="button" onClick={() => setResult(runPersistenceVariation(variation))}>Run persistence check</button>
    <div aria-live="polite">
      {result && <><p><strong>{result.verdict}</strong> · {result.passed ? "Matches expected advisory" : "Unexpected advisory"}</p>
        <ul>{result.timeline.flatMap(step => step.transitions.map((transition, index) => <li key={step.shiftId + index}>{step.label} · {transition.from ?? "New"} → {transition.to} · {transition.rule}</li>))}</ul>
        {result.findings.length > 0 && <ul>{result.findings.map((finding, index) => <li key={index}>{finding.detail}</li>)}</ul>}
      </>}
    </div>
  </section>;
}
