import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader, SiteFooter } from "@/components/site";
import { AdversarialCheck } from "@/components/adversarial-check";
import { PersistenceChallenge } from "@/components/persistence-challenge";
import { adversarialCases } from "@/lib/adversarial";

export const metadata: Metadata = { title: "Adversarial checks" };
export default function BreakPage() {
  return <><SiteHeader current="break"/><main className="method shell judge-page">
    <p className="eyebrow">Controlled evidence tests</p>
    <h1>Try to break the advisory.</h1>
    <p className="method-lede">Each check runs CarryLock’s rules on synthetic notes and scripted faults. Results come from the local engine. The checks make zero provider calls.</p>
    <nav className="review-actions" aria-label="Demonstration links"><Link className="text-link" href="/judge">Back to the walkthrough</Link><Link className="text-link" href="/proof">View measured proof</Link></nav>
    <PersistenceChallenge/>
    <div className="adversarial-grid">{adversarialCases.map(test => <AdversarialCheck key={test.id} {...test}/>)}</div>
  </main><SiteFooter/></>;
}
