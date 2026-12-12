"use client";

import { useEffect, useRef, useState } from "react";
import { Result } from "./workspace";
import type { ReviewResponse } from "@/lib/receipt";

export function JudgeReview({ scenarioId }: { scenarioId: string }) {
  const [ready, setReady] = useState<boolean | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ReviewResponse | null>(null);
  const [error, setError] = useState(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/review", { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(health => setReady(health?.graphReady === true))
      .catch(() => { if (!controller.signal.aborted) setReady(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (result) resultHeading.current?.focus({ preventScroll: true });
  }, [result]);

  async function run(mode?: "graph") {
    setRunning(true);
    setError(false);
    setResult(null);
    try {
      const response = await fetch("/api/review", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenarioId, mode }),
      });
      if (!response.ok) throw new Error("Review unavailable");
      setResult(await response.json() as ReviewResponse);
    } catch {
      setError(true);
    } finally {
      setRunning(false);
    }
  }

  return <section className="judge-step" aria-labelledby="review-demo">
    <h2 id="review-demo">Run the handover review</h2>
    <div className="review-actions">
      <button className={"button " + (ready ? "secondary" : "primary")} type="button" disabled={running}
        onClick={() => run()}>Run offline review</button>
      <button className={"button " + (ready ? "primary" : "secondary")} type="button" disabled={running || !ready}
        onClick={() => run("graph")}>Run live graph</button>
    </div>
    <p className="field-intro">Offline review replays curated observations. {ready ? "Live graph runs use the raw synthetic notes." :
      ready === false ? "Live Graph Sharding is unavailable on this deployment. The proof page includes saved genuine executions." : "Checking live graph availability…"}</p>
    {running && <p role="status">Reconciling the handover…</p>}
    {error && <p role="alert">The review could not run. Try again.</p>}
    {result && <>
      <h3 ref={resultHeading} tabIndex={-1}>Evidence and receipt</h3>
      <Result data={result}/>
    </>}
  </section>;
}
