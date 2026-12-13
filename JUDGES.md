# Judge guide

CarryLock checks whether industrial restrictions survive a shift change. A missing handover line or a maintenance-complete claim cannot satisfy a closure requirement. CarryLock provides an advisory for qualified reviewers using synthetic data.

[Watch the recorded console demonstration](https://carrylock.vercel.app/media/carrylock.mp4) or [inspect the completed continuity run](public/media/continuity-run.jpg).

| Claim | Reproduce | Measured evidence |
| --- | --- | --- |
| An unresolved restriction survives a rewritten handover | Open /break, select a variation for PSV-416, and run the persistence check. Compare omission, wrong permit and verified closure. | The local engine evaluates the expected advisory and displays actual state transitions. See [challenge inputs](src/lib/persistence-challenge.ts) and [regression test](tests/persistence-challenge.test.ts). |
| CarryLock invokes its own OpenServ graph | Open /proof and inspect the recorded Responses run IDs. Open the trace in an authorized OpenServ session. | The missing-reinstatement run returned HOLD with both expected evidence items. Its original strict-scoring failure is retained. The verified-closure run returned NO_CONFLICT_FOUND and passed strict scoring. [Live receipts](docs/graph-live-results.json). |
| Model failure preserves review authority | Run the controlled faults on /break or run the offline evaluation. | The 36-review offline graph benchmark recorded 36 strict matches and zero unsafe false clears. [Methods and scope](docs/EXPANSION.md). |

## Reproduce offline

Run npm ci, npm test, npm run eval:graph -- --repeat 3, then npm run dev. Open /judge, follow the first handover, and continue to /break and /proof. These steps require zero paid provider calls with the default local flags off.

## Execution boundary

Evidence Extraction **gr_6cac4368583ced30** reads the raw handover. After CarryLock checks evidence grounding, Obligation Continuity v3 **gr_7c0f9c491a267ad6** reconciles the obligation history using one Script node. CarryLock independently checks the hosted verdict and obligation states before publishing its advisory. Public paid live graph execution stays disabled while production shared accounting and abuse controls are unverified. Saved genuine executions and offline challenge runs remain available without sign-in.

## One-minute recording sequence

1. 0–12s. Start at /judge and point to the unresolved PSV-204 reinstatement.
2. 12–27s. On /break, run omission and matching closure for the same PSV-416 obligation. Show the state transitions and the matching register record.
3. 27–47s. Open /proof and the authorized OpenServ console. Show the actual canvas and run, then the recorded advisory and evidence.
4. 47–60s. Show the strict-scoring miss alongside the passing case. State where reconciliation runs and where billing data is incomplete.

Draft X copy for review: “A hazard doesn’t end because a shift does. CarryLock keeps unresolved restrictions visible through handover changes. In our expansion demo, OpenServ Graph Sharding extracts evidence and CarryLock checks the source quotes and closure record. Watch the graph run and try removing the reinstatement evidence yourself.”

The [official entry page](https://www.openserv.ai/hackathon-2-expansion-round) requires showing the console and graph submission in the X post and then sending the form. Confirm production routes and capture a console recording before using the draft.

[Hosted continuity v3 receipts](docs/graph-continuity-v3-live-results.json) show four strict passes across the final attempts, with both incomplete attempts preserved. The verified-closure control returned NO_CONFLICT_FOUND. The suspended-permit control retained HOLD with a CONFLICT obligation. The OpenServ paths are linked from /proof.

For the complete 12-case equivalent comparison, the two genuine persistence variants and the console inventory, see [Final expansion evidence](FINAL-EVIDENCE.md). The X draft and recording sequence are in the [submission package](EXPANSION-SUBMISSION.md).

[Final acceptance report](docs/FINAL-ACCEPTANCE.md) documents the corrected hosted handoff and remaining organizer and recording gates.
