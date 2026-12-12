# CarryLock Graph Sharding

## Offline results

- Baseline main was `24d0ab37c7546640b56fa7e6a45d73a7cf6d5536`. Recovery tag `pre-graph-sharding-expansion-2026-12-01` points there. The local checkpoint before the Responses adapter is `pre-live-graph-sharding-2026-12-03` at `0b2e40b438080f0c886941a90bb071291d970aeb`. The original submission tag resolves to `74ae6ec5fb9cd16025e70f5a0384cf44b235294b`.
- The full deterministic reviews match the pre-expansion snapshots for 16 fixtures and 12 evaluation cases. The v2.2 system prompt and JSON response format match their original SHA-256 hashes, including the serialized schema.
- The offline graph evaluation replayed curated model outputs across 12 cases and 3 repetitions. It returned 36 strict matches, 36 matching local traces and zero unsafe false clears or false holds. These measurements cover CarryLock's logic using test doubles.
- The offline test suite exercises failed and partial executions, missing or mismatched provenance, rejected evidence, malformed and truncated extraction, invalid or low-confidence triage, timeouts, Redis failure, quota, encrypted caching and reservation settlement. Chrome exercised the four fixture replays, all four graph buttons with test-double responses, the custom graph action, receipt download and the 320 px inspector layout. The browser graph check recorded zero external requests.
- The December 3 Responses transport tests replayed all 12 cases with mocked HTTP responses and checked that dropping every extracted event still produced a hold or review on the 10 non-clear cases. The local production build passed the demo walkthrough at desktop and 320 px. The six adversarial checks passed, with zero external browser requests.

Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` and `npm run eval:graph -- --repeat 3`. To run the browser graph check, start the local development server with live extraction disabled, set `CARRYLOCK_CHECK_GRAPH=1` and `CARRYLOCK_BROWSER_ARTIFACTS` to a scratch directory, and run `node --import tsx scripts/demo-browser.mjs`. The graph browser check requires localhost and injects test responses in the browser only.

## Runtime behavior

A preset without a mode replays synthetic annotations. For a preset with `mode: "graph"`, CarryLock resolves the preset to its raw review input. Custom requests default to direct SERV, and `mode: "direct"` explicitly selects that path. The live graph actions require `graphReady` from `GET /api/review`. Until the provider adapter is configured, graph requests yield a `graph_unavailable` receipt and a review requirement or a deterministic hold.

The shared budget ledger stays on version 1. The application reserves the approved dollar and model-call bounds before the provider request. A completed Responses execution books the full approved bound when the actual charge and call count are unavailable. Failed or incomplete executions keep the reservation and duplicate fence. A cached run keeps its original execution IDs and is flagged as a cache hit. The explicit production opt-in accepts only the bundled scenarios and requires expansion Redis.

Graph triage accepts a closed set of referrals. Its initial confidence threshold is 0.80 on CarryLock's normalized scale. Valid triage adds advisory context. Invalid, unexpected, missing or low-confidence triage is recorded as an issue when applicable. Deterministic reconciliation sets the verdict floor. The graph evidence record reports both schema and grounding rejections by candidate index.

## Provider verification

The authenticated expansion organization has an active Graphs workspace and a $11.00 credit balance. The guide documents `POST /v1/responses` with a saved `gr_` ID as `model` and JSON serialized into `instructions`. CarryLock uses the saved graph's custom schema. Receipts show the documented `x-openserv-request-id`, Responses ID, available token counts and elapsed time observed by CarryLock. The API response does not document node receipts or graph charges. The console's Runs view exposes those details. A configured revision is CarryLock's deployment label. OpenServ may retain a graph ID when changing the graph in place. [Graphs guide](https://console.openserv.ai/graphs/docs) · [Responses reference](https://docs.openserv.ai/serv-reasoning/api/responses)

`npm run graph:assets` emits the exact v2.2 extraction prompt and output schema, an input schema matching the serialized shifts and equipment, a synthetic smoke input, the triage contract and the standalone deterministic Script bundle under `.carrylock/graph-assets`. The bundle matches the web reviewer in an isolated JavaScript context. OpenServ Script nodes run sandboxed JavaScript with no imports, files or network. Plan A uses `SERV_GRAPH_ADVISORY_INPUT=native-v1` once OpenServ accepts the reviewed code and the Decision receives only the Script signals. Outbound HTTPS is unavailable for Plan B. The advisory graph also accepts the default `signals` contract for a local-reconciliation fallback if the platform prevents supplying Script code. In both modes, CarryLock verifies source evidence and sets the verdict locally.

OpenServ lists GPT-6-Luna at $0.13 input and $0.65 output per million tokens. GPT-5.4 Mini remains the historical direct comparator. The saved graph's node inspector lists Jev at $0.055 input and zero output per million tokens. [Model prices](https://docs.openserv.ai/serv-reasoning/models) · [OpenServ changelog](https://docs.openserv.ai/changelog/overview)

The expansion credential returned HTTP 200 from the documented, no-credit `GET /v1/models` catalog. Its GPT-6-Luna entry lists a 1M context and 128K maximum output. Pricing those two limits separately gives about $0.22 for one catalog model call. That figure covers the model invocation only. The catalog returned 40 models and exposed no saved graphs or generation quote. [Model catalog API](https://docs.openserv.ai/serv-reasoning/api/index#list-models)

The approved local ceiling is $2.00. Agent and Decision steps bill model calls, Script steps cost zero, and the graph may add input mapping and output formatting calls. AutoFlip reported that the graph endpoint required a balance above its estimated maximum before running several Sol-pinned graphs. Changing `max_output_tokens` did not reduce that estimate. CarryLock enforces its own ceiling through its ledger. OpenServ's Billing surface shows the organization credit pool. [Graphs costs](https://console.openserv.ai/graphs/docs#limits) · [AutoFlip's Dec 3 smoke results](https://raw.githubusercontent.com/aspekt19/autoflip/HEAD/docs/graphs/expansion/created/model-per-step-smoke.md)

OpenServ's TypeScript and Python agent SDKs cover the agent platform. Its public Platform Client covers agents, workflows, tasks, and triggers. The SERV SDK integration guide uses OpenAI-compatible transport, which CarryLock already implements directly. The public client and SDK surfaces reviewed do not expose a Graph Sharding cost-quote or import method. [Agent SDK](https://github.com/openserv-labs/sdk) · [Python SDK](https://github.com/openserv-labs/python-sdk) · [Platform Client](https://github.com/openserv-labs/client) · [SERV SDK integration](https://docs.openserv.ai/serv-reasoning/sdk-integration)

## First live run

OpenServ generated `gr_6cac4368583ced30` with the v2.2 prompt and both custom schemas. Billing displayed $11.00 before and after generation. The final graph has four Luna Agent nodes, two Jev Decision nodes and seven Script nodes. Both loops revisit Jev and Scripts only. OpenServ's compiler note confirms the 50-visit limit and warns that dense handovers can exhaust it. [Saved graph](https://console.openserv.ai/graphs?graph=6b11e244e160a7cb115e48f0)

CarryLock reserved $1.50 for one no-tool request. The synthetic payload matches the custom input schema, and the allowance covers four Luna Agents, a Luna final-formatting call and up to 16 Jev decisions within the 50-visit limit. The provider recorded $0.004, 11.4 seconds and 30 visits for the missing reinstatement case. CarryLock received HTTP 200 in 15.127 seconds and 44,176 reported tokens. It matched both expected grounded events and produced the expected `HOLD`. [OpenServ trace](https://console.openserv.ai/graphs?graph=6b11e244e160a7cb115e48f0&run=25ba5ac0-8ed0-462d-9348-f4abc777ef5d)

The original live report retains a strict-scoring miss. The local guard incorrectly flagged two valid quotes that crossed sentence or clause boundaries. The guard now checks the source offsets of each cue against the grounded quote. The saved response meets strict scoring in an offline replay with the fix. The published report preserves the original result and attributes the displayed charge and visit counts to the console trace. Local evaluation allows up to 105 seconds for the evidence request. The web request retains its existing time limits.

`npm run eval:graph:live` stores results under `.carrylock/`. The `--all` option runs the same 12 cases as the proof page and stops on an unsafe false clear, unavailable execution or unresolved accounting. Review the native entry point, deployed prompt, model limits, node wiring and total charge against the saved graph before enabling the public demo.

On December 4, the provider Usage page associated 11 billed model events with the first run and reported less than one cent total. The local expansion ledger retained the original $1.50 reservation in its audit record and applied a verified conservative charge of $0.01. The local-only `npm run eval:graph:reconcile -- RUN_ID UPPER_MICROS` command requires a completed, identifiable run and an upper bound verified against OpenServ Usage. Rounded console charges are kept separate from exact billable cost fields.

The second live case verified closure with authorized reinstatement evidence. It matched both expected evidence items and returned the expected `NO_CONFLICT_FOUND` with no issues. CarryLock received HTTP 200 in 14.424 seconds and 34,618 reported tokens. Its $1.50 reservation remains counted while its provider charge is unverified. [Closure run](https://console.openserv.ai/graphs?graph=6b11e244e160a7cb115e48f0&run=b770cce8-85dc-4201-ac59-62c91b11ae01)

## Demo and account isolation

The judge walkthrough opens on the missing PSV-204 reinstatement. `/break` executes fixed synthetic faults against the deterministic reviewer. `/proof` shows the latest-shift baseline, both recorded direct v2.2 runs on the 12-case dataset, and the live graph runs. The baseline matched 4 of 12 and yielded eight unsafe false clears. The historical direct path matched 24 of 24 strictly across two repeats, with zero unsafe false clears.

Chrome reached proof from the judge page in 11.5 seconds during one local automated walkthrough. The six scripted adversarial checks passed, and the judge, proof and adversarial pages fit a 320 px viewport. Set `CARRYLOCK_CHECK_COMPETITION=1` to rerun those browser checks.

The hackathon credential belongs to a different credit pool than the original credential. With `SERV_BUDGET_ACCOUNT=expansion`, the local path defaults to `.carrylock/serv-expansion-ledger.json` and its history starts at zero. Shared expansion storage uses its own Redis configuration and `carrylock:serv-budget:expansion:v1`. Keep previous account files, reservations and Redis keys intact. Both expansion ceilings default to zero. Leave live flags off until the account credential is installed and the applicable price and ceiling are confirmed.

The expansion deadline is December 15, 2026 at 23:59 UTC, or December 16 at 00:59 in Lagos. [Expansion round](https://www.openserv.ai/hackathon-2-expansion-round) · [Submission form](https://openserv.typeform.com/to/jPamvEJA)

### December 12 provider verification

All four public synthetic scenarios now have completed Responses runs for the evidence graph. Advisory and obligation state matched in four of four. Three of four matched strictly, with the original missing-reinstatement failure retained. The suite recorded zero unsafe false clears and zero false holds. The first December 12 permit attempt was declined by CarryLock before any provider execution because its local call quota preserved five final-demo calls. The single retry raised only the local call-count limit and kept the $2 monetary cap.

OpenServ Usage listed nine rounded closure charge lines, eight bypass charge lines and ten suspended-permit charge lines. Their displayed sums were below one cent each. The local ledger conservatively settled each for $0.01 and books $0.04 across the four verified runs. Rounded activity lines do not populate exact run-cost fields. The second graph has not been commissioned.

### Reconciliation commissioning check

The authenticated Graphs guide distinguishes generation from execution. It requires a positive organization balance for fresh generation and documents model rates for execution, including optional mapping and final-response calls. It does not quote a generation price or expose a per-generation limit. The Pricing page lists Graph Sharding as upcoming. CarryLock's local ledger cannot cap a Generate action made in the provider console.

To verify a bounded commissioning run, run `npm run graph:assets` for the exact generation prompt, synthetic input and expected deterministic output. Inspect the generated source and bindings before invoking it. The parity test checks the bundled output for verdict, action dependencies, obligation identities and states, closure requirements, findings, and transitions against the local engine. This is local bundle evidence. It does not establish a hosted run or application integration.

### Hosted continuity candidate

OpenServ accepted one generation job for [CarryLock Obligation Continuity](https://console.openserv.ai/graphs?graph=6b1daffa2eead3c18bf9ec9e), model ID `gr_b880684b89de667e`. The application has an opt-in `continuity-v1` transport mode. It submits the prepared evidence and compares the hosted verdict and each equipment, permit, restriction type and state against the local engine. A malformed or disagreeing result adds a visible review issue. The locally computed advisory retains authority.

During finalization, the generated node goal specified an empty closure-authority allowlist. That candidate can retain a restriction through omission but cannot establish valid verified closure under that goal. The generated candidate must pass the positive closure control as well as the hold cases before it is pinned for release.

The graph finished with one Script, `reconcile_obligations`. Usage stayed at 38 requests and $0.01 rounded spend after generation, with no attributable generation event. The first composed live closure control completed both provider runs. The Script used zero tokens and the console showed one step, 118 ms, and $0.00. It returned HOLD with an UNRESOLVED obligation and “Closure authorization unverified” for the supplied matching supervisor record. The local engine returned NO_CONFLICT_FOUND and the application surfaced REVIEW_REQUIRED because the outputs disagreed. This is a failed positive control, not a production candidate.

The composed control has nine extraction charge events totaling $0.0022 in rounded line items, and no billed Script event. CarryLock retains the $1.50 reservation because its local reconciliation command supports completed single-graph receipts. The local expansion ledger books $1.54, including this reservation. [Evaluation receipt](graph-continuity-live-closure.json) and [Script trace](https://console.openserv.ai/graphs?graph=6b1daffa2eead3c18bf9ec9e&run=033855e1-00da-4794-926a-263787474984).
