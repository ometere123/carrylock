import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site";
import { JudgeReview } from "@/components/judge-review";
import { getFixture } from "@/lib/fixtures";
import { latestShiftVerdict } from "@/lib/evaluation-baseline";
import { reconcile } from "@/lib/engine";

export const metadata: Metadata = { title: "60-second judge demo" };

export default function JudgePage() {
  const fixture = getFixture("relief-reinstatement")!;
  const review = reconcile(fixture.input, fixture.events);
  const omitted = review.timeline.find(shift => shift.obligations.some(item => item.omitted));
  return <><SiteHeader current="judge"/><main className="method shell judge-page">
    <p className="eyebrow">60-second walkthrough · Synthetic handover</p>
    <h1>The valve went missing from the notes.</h1>
    <p className="method-lede">A proposed restart depends on PSV-204. The first two shifts report the relief valve unavailable. The third shift drops the restriction from its handover.</p>
    <section className="panel field-panel judge-step" aria-labelledby="follow-valve">
      <h2 id="follow-valve">Follow PSV-204 across three shifts</h2>
      <ol className="guided-shifts">{fixture.input.shifts.map(shift => {
        const evidence = review.events.find(event => event.shiftId === shift.id && event.evidence.source === "shift");
        return <li key={shift.id}><strong>{shift.label}</strong><blockquote>{evidence?.quote ?? shift.notes}</blockquote>
          {shift.id === omitted?.shiftId && <span className="badge review">Missing from handover</span>}</li>;
      })}</ol>
      <div className="judge-comparison">
        <span>Latest shift alone <strong>{latestShiftVerdict(fixture).replaceAll("_", " ")}</strong></span>
        <span>CarryLock’s full history <strong>{review.verdict}</strong></span>
      </div>
    </section>
    <JudgeReview scenarioId={fixture.id}/>
    <section className="judge-step">
      <h2>Follow the proof</h2>
      <p>Language extraction proposes evidence. Code verifies quotations, carries obligations forward and requires an authorized closure record. The graph trace shows which steps ran when a live execution is available.</p>
      <div className="review-actions">
        <Link className="button primary" href="/proof">See measured proof</Link>
        <Link className="button secondary" href="/break">Try adversarial checks</Link>
      </div>
    </section>
  </main><SiteFooter/></>;
}
