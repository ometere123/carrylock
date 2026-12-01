# CarryLock Graph Sharding

## Offline results

- Baseline main was `24d0ab37c7546640b56fa7e6a45d73a7cf6d5536`. Recovery tag `pre-graph-sharding-expansion-2026-12-01` points there. The original submission tag resolves to `74ae6ec5fb9cd16025e70f5a0384cf44b235294b`.
- The full deterministic reviews match the pre-expansion snapshots for 16 fixtures and 12 evaluation cases. The v2.2 system prompt and JSON response format match their original SHA-256 hashes, including the serialized schema.
- The offline graph evaluation replayed curated model outputs across 12 cases and 3 repetitions. It returned 36 strict matches, 36 matching local traces and zero unsafe false clears or false holds. These measurements cover CarryLock's logic using test doubles.
- The offline test suite exercises failed and partial executions, missing or mismatched provenance, rejected evidence, malformed and truncated extraction, invalid or low-confidence triage, timeouts, Redis failure, quota, encrypted caching and reservation settlement. Chrome exercised the four fixture replays, all four graph buttons with test-double responses, the custom graph action, receipt download and the 320 px inspector layout. The browser graph check recorded zero external requests.

Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` and `npm run eval:graph -- --repeat 3`. To run the browser graph check, start the local development server with live extraction disabled, set `CARRYLOCK_CHECK_GRAPH=1` and `CARRYLOCK_BROWSER_ARTIFACTS` to a scratch directory, and run `node --import tsx scripts/demo-browser.mjs`. The graph browser check requires localhost and injects test responses in the browser only.

## Runtime behavior

A preset without a mode replays synthetic annotations. For a preset with `mode: "graph"`, CarryLock resolves the preset to its raw review input. Custom requests default to direct SERV, and `mode: "direct"` explicitly selects that path. The live graph actions require `graphReady` from `GET /api/review`. Until the provider adapter is configured, graph requests yield a `graph_unavailable` receipt and a review requirement or a deterministic hold.

The shared budget ledger stays on version 1. Graph execution reserves the two-model worst-case path against the same limits and preserves existing history. Graph runs settle using reported node costs and the count of executed model nodes when the trace supports it. Unconfirmed accounting retains the outstanding reservation and prevents an identical paid retry. A cached run keeps its original execution IDs and is flagged as a cache hit.

Graph triage accepts a closed set of referrals. Its initial confidence threshold is 0.80 on CarryLock's normalized scale. Valid triage adds advisory context. Invalid, unexpected, missing or low-confidence triage is recorded as an issue when applicable. Deterministic reconciliation sets the verdict floor. The graph evidence record reports both schema and grounding rejections by candidate index.

## Provider verification

The Expansion Round describes Script, Decision and Agent nodes and asks entrants to show their graph in the console. The signed-in workspace's Integration and Docs did not expose a saved-graph invocation contract. The Pricing screen listed Graph Sharding v3 as coming soon and did not quote graph rates. The public Responses reference documents model inference. [Expansion Round](https://www.openserv.ai/hackathon-2-expansion-round) · [Responses reference](https://docs.openserv.ai/serv-reasoning/api/responses)

The provider adapter, runtime selection and metered acceptance remain pending. Required provider evidence includes a beta-enabled Graphs view or official beta guide with Script runtime and outbound-access details, a saved-graph API request and success and failure trace examples with credentials removed, and the complete charge model for the workspace and its API key. Plan A takes precedence if Script nodes can run CarryLock's code. Plan B requires supported outbound HTTPS. Plan C requires confirmed limits on the other two options.

No graph execution IDs, costs, latencies or replay measurements have been collected from OpenServ. No live graph credits were spent. A paid smoke run requires a verified price bound and explicit approval of the spend ceiling.

## Demo and account isolation

The judge walkthrough opens on the missing PSV-204 reinstatement. `/break` executes fixed synthetic faults against the deterministic reviewer, and `/proof` compares the latest-shift baseline with both recorded direct v2.2 runs on the 12-case dataset. The baseline matched 4 of 12 and yielded eight unsafe false clears. The historical direct path matched 24 of 24 strictly across two repeats, with zero unsafe false clears. The live graph comparison is pending genuine executions.

Chrome reached proof from the judge page in 11.5 seconds during one local automated walkthrough. The six scripted adversarial checks passed, and the judge, proof and adversarial pages fit a 320 px viewport. Set `CARRYLOCK_CHECK_COMPETITION=1` to rerun those browser checks.

The hackathon credential belongs to a different credit pool than the original credential. With `SERV_BUDGET_ACCOUNT=expansion`, the local path defaults to `.carrylock/serv-expansion-ledger.json` and its history starts at zero. Shared expansion storage uses its own Redis configuration and `carrylock:serv-budget:expansion:v1`. Keep previous account files, reservations and Redis keys intact. Both expansion ceilings default to zero. Leave live flags off until the account credential is installed and the applicable price and ceiling are confirmed.

The expansion banner lists December 1–15, 2026. The linked Typeform accepts entrants, and its opening screens expose no cutoff hour or timezone. The signed-in workspace exposed direct inference and organization billing. The reachable menus and documentation showed no graph editor, saved-graph run action, or graph-specific rates. [Expansion round](https://www.openserv.ai/hackathon-2-expansion-round) · [Submission form](https://openserv.typeform.com/to/jPamvEJA)

OpenServ’s November 30 announcement directs eligible builders to a second-cohort application. The expansion page separately says participants have beta access. The reachable workspace surface established neither an active entitlement nor a denial. The application and submission forms serve different purposes. [Beta announcement](https://www.teapaw.org/openservai/status/2127423964095926347) · [Beta application](https://openserv.typeform.com/graphsharding)

AutoFlip’s merged beta example shows a `Graphs → New graph` console entry and an application calling `/v1/responses` with a `gr_` model identifier. Its author reported one completed run and seven HTTP 502 failures. Its JSON schema is the application's contract. This is third-party evidence for a beta transport, with workspace entitlement, Script capabilities, response metadata and billing still to verify for CarryLock. [AutoFlip pull request](https://github.com/aspekt19/autoflip/pull/234)
