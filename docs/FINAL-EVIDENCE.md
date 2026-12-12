# Expansion evidence

## Same 12 synthetic cases

| Measure | Historical direct SERV v2.2, two passes | Composed v3, first attempt | Composed v3, latest attempt |
| --- | ---: | ---: | ---: |
| Strict matches | 24 / 24 | 7 / 12 | 9 / 12 |
| Advisory agreement | 24 / 24 | 10 / 12 | 11 / 12 |
| Complete scored review | 24 / 24 | 7 / 12 | 9 / 12 |
| Grounded precision / recall | 100% / 100% | 100% / 86.4% | 100% / 86.4% |
| Hosted / local advisory and obligation agreement | Local only | 11 / 12 | 11 / 12 |
| Unsafe false clears / false holds | 0 / 0 | 0 / 0 | 0 / 0 |
| Provider latency p50 / p95 | 1,973 / 2,524 ms | 8,453 / 10,790 ms | 8,453 / 10,790 ms |
| Response tokens p50 / p95 | 1,368 / 1,488 | 34,370 / 44,078 | 34,370 / 44,197 |
| Cost per review | $0.002775 catalog estimate | $0.01 verified conservative booking | $0.01 verified conservative booking |

Provider latency is the observed request latency for direct SERV and the sum of both request latencies for composed runs. The token figures come from the Responses and Chat Completions usage records. Cost measures use different conventions. These results establish no cost or accuracy improvement. Complete scored review includes execution and evidence checks. The two selective retries are retained, so the latest column is not an independent repeat. The established dataset includes two previously held-out cases. No new independent held-out set was run.

The 14 composed attempts include two reruns. Alias grounding was incomplete, the wrong-permit case disagreed on obligation state, and an unseen alias omission produced a conservative advisory difference. All results are included. The final expansion ledger books $0.25 against the $2 limit, including prior development and the two separate challenge runs.

- [Composed receipts, all attempts](graph-continuity-v3-live-results.json)
- [Historical direct SERV](serv-recovery-results.json)
- [Hosted challenge receipts](graph-persistence-live-results.json)

## Authenticated console observations

The configured extraction graph [gr_6cac4368583ced30](https://console.openserv.ai/graphs?graph=6b11e244e160a7cb115e48f0) has 13 nodes. Luna Agents are prepare_observation_evidence, prepare_event_output, audit_shift_processing and write_coverage_entries. Jev Decisions are classify_observations and classify_shift_coverage. Script nodes are check_literal_grounding, select_observation_candidate, group_equivalent_observations, record_observation_classification, select_shift_coverage, record_shift_coverage and assemble_and_validate_response.

The [passing closure extraction trace](https://console.openserv.ai/graphs?graph=6b11e244e160a7cb115e48f0&run=3618bd11-4b9b-4be1-9490-050849aeba7b) showed 24 visits and $0.002 rounded cost. It prepared candidates, checked literal grounding, looped over candidate classification, grouped equivalent observations, prepared the output, audited shifts, looped over coverage, wrote coverage and assembled the response.

Continuity v3 [gr_7c0f9c491a267ad6](https://console.openserv.ai/graphs?graph=6b1db4f62eead3c18bf9ecce) has the single reconcile_shift_obligations Script. The [matching closure trace](https://console.openserv.ai/graphs?graph=6b1db4f62eead3c18bf9ecce&run=a9ea91e1-1182-45fa-a7ca-8d1dd054c357) displayed one step, 82 ms, $0.00, and OPEN → CLOSED_VERIFIED. The Responses receipt shows zero tokens. The corresponding [omission](https://console.openserv.ai/graphs?graph=6b1db4f62eead3c18bf9ecce&run=6b725838-6c53-4629-8150-b863d1b61191) and [missing register record](https://console.openserv.ai/graphs?graph=6b1db4f62eead3c18bf9ecce&run=ef3b721b-1c11-4378-983b-6b22dd1854d9) runs kept PSV-416 on HOLD.

Both canvases were captured in the authenticated browser. The browser export policy blocked saving the captures to the repository. This inventory is a transcript of visible console observations. The console guide documents What-if Replay, but the inspected Script visit did not expose a replay action. The challenge comparisons used separate genuine executions.

## Public demo availability

Production returns graphReady=false. The expansion route requires an explicit opt-in, an account-specific shared Redis store, spend and call limits, and synthetic presets. The tested local safeguards include reservation fencing, encrypted caching and no production access to arbitrary graph inputs. Shared production ledger provisioning and production abuse verification are outstanding, so the judge view uses saved executions.
