"use client";

import { useState } from "react";
import type { AdversarialResult } from "@/lib/adversarial";

export function AdversarialCheck({ id, title, description }: { id: string; title: string; description: string }) {
  const [state, setState] = useState<AdversarialResult | "running" | "error" | null>(null);
  async function run() {
    setState("running");
    try {
      const response = await fetch("/api/break?case=" + encodeURIComponent(id), { method: "POST" });
      if (!response.ok) throw new Error("The check did not complete.");
      setState(await response.json() as AdversarialResult);
    } catch {
      setState("error");
    }
  }
  return <article className="panel field-panel adversarial-card">
    <h2>{title}</h2><p>{description}</p>
    <button className="button secondary small" type="button" disabled={state === "running"} onClick={run}
      aria-label={"Run check for " + title}>Run check</button>
    <div aria-live="polite">
      {state === "running" && <p>Checking evidence…</p>}
      {state === "error" && <p role="alert">The check could not run. Try again.</p>}
      {state && typeof state === "object" && <>
        <p><span className={"badge " + (state.passed ? "closed" : "hold")}>{state.passed ? "PASS" : "FAIL"}</span>
          {" "}{state.verdict.replaceAll("_", " ")} · {state.elapsedMs} ms locally</p>
        <p>Expected {state.expectedVerdict.replaceAll("_", " ")} with {state.expectedRule.replaceAll("_", " ").toLowerCase()}.</p>
        {state.groundingRejections > 0 && <p>{state.groundingRejections} candidate rejected during grounding.</p>}
        <ul>{state.findings.map((item, index) => <li key={item.code + index}><strong>{item.title}.</strong> {item.detail}</li>)}</ul>
      </>}
    </div>
  </article>;
}
