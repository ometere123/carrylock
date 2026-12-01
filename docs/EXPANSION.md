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
