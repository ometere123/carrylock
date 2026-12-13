# Final acceptance evidence

Recovery tag: pre-final-acceptance-2026-12-13 points at d00215a. The release uses the existing [extraction](https://console.openserv.ai/graphs?graph=6b11e244e160a7cb115e48f0) and [continuity v3](https://console.openserv.ai/graphs?graph=6b1db4f62eead3c18bf9ecce) graphs. The production launch keeps paid access disabled. The original submission tag remains intact.

```mermaid
flowchart LR
  A[Raw synthetic shifts] --> B[OpenServ Evidence Extraction]
  B --> C[CarryLock checks quotes, identity and coverage]
  C --> D[OpenServ Continuity v3 Script]
  C --> E[Independent local engine]
  D --> F[Compare advisory and obligation states]
  E --> F
  F --> G[Advisory and review receipt]
```

## Wrong-permit correction

The original [hosted trace](https://console.openserv.ai/graphs?graph=6b1db4f62eead3c18bf9ecce&run=17107528-5523-488e-93bb-af8a5cb8cc2b) received an observation whose quote explicitly named PTW-111 but whose permit field was null. It emitted a new permitless UNKNOWN tuple. The same run kept PTW-110 OPEN and treated the authorized PTW-111 record as CLOSED_VERIFIED. The local engine rejected the unscoped quote. The adapter now passes only independently grounded, canonicalized events to continuity. Original extraction candidates, raw quotes, and rejection indices remain visible to the local reviewer. The new cache namespace prevents prior prefilter receipts from satisfying the new request.

The corrected live rerun kept HOLD and agreed with the local engine on the advisory and obligation identities and states. It still recovered only half the expected evidence and therefore failed strict scoring. The original full benchmark remains intact. [Prior benchmark](graph-continuity-v3-live-results.json)

## Performance and identity

The comparable historical direct run remains at about 1,973 ms and 1,368 median tokens. The released composed path has about 8,453 ms and 34,370 median tokens on first attempts. One genuine closure extraction showed 24 visits: four Agent visits, five Decision visits and fifteen Script visits. The observations and coverage loops repeated five Jev visits. The standalone continuity run reported zero tokens. These data locate the additional work in the extraction graph, but do not isolate context mapping overhead, model differences or the per-visit allocation. The direct path and graph path used different models and execution structures. No performance optimization or candidate model comparison was promoted.

Existing identity grounding accepts case-insensitive configured identities only when the literal source quote supports them. Ambiguous aliases are unresolved. The two alias benchmark failures lacked an independently grounded candidate, so downstream normalization could not restore the missed evidence. The new HSE-derived controls verify omission persistence, alias ambiguity and preservation of original offsets in local execution. They have not been run through a hosted candidate. [Precommitted controls](HSE-SYNTHETIC-CONTROLS.md)

A compact graph would need an authenticated, bounded generation path and a new complete comparable evaluation before promotion. The build window was used for the submission package and the independently verified downstream fix. No replacement graph was generated. The verification contract currently covers advisory verdict and obligation identity/type/state. Its output diagnostics and rejection indices are surfaced. It does not establish parity of transitions, findings, closure authority references, or action dependencies. Neither agreement nor zero false clears in this synthetic suite demonstrates general industrial safety.

## Submission gates

| Gate | Status |
| --- | --- |
| Two released graphs, 14 configured nodes, zero-token continuity, recorded execution IDs | Verified in [console inventory and traces](FINAL-EVIDENCE.md). |
| Historical and composed benchmarks, challenge controls, failed attempts | Preserved in [evaluation evidence](FINAL-EVIDENCE.md). No new full repetition in this acceptance pass. |
| Alias failure and permit disagreement | Investigated. The incorrect hosted permitless tuple is prevented by the new handoff. Alias extraction recall remains open. |
| Public paid graph execution | Disabled pending shared production ledger and abuse verification. |
| Deadline | Organizer announced December 15. Exact time and time zone remain unverified. |
| Direct expansion form and fields | Blocked on organizer link. The official public page gives only the X and form sequence. |
| Console evidence and recording | Canvases and traces inspected. Repository screenshots and MP4 need manual recording because authenticated browser export was unavailable. [Exact sequence](EXPANSION-SUBMISSION.md#organizer-verification-and-capture-handoff) |
| X submission and feedback | [X draft](EXPANSION-SUBMISSION.md) and [feedback](OPENSERV-FEEDBACK.md) prepared. No external submission made. |

## Acceptance reruns

The verified-closure control returned REVIEW_REQUIRED when OpenServ marked a shift incomplete on the first attempt. Both recognizers agreed and there was no unsafe clear. Its bounded retry passed strict scoring with NO_CONFLICT_FOUND and both expected evidence items. The earlier wrong-permit result is retained separately. These are targeted checks rather than a new independent twelve-case repetition. All three acceptance attempts were reconciled with OpenServ Usage under one-cent bounds. The cumulative local ledger books $0.28 of the authorized $2.

- [Corrected wrong-permit receipt](graph-acceptance-wrong-permit.json)
- [Verified closure, first attempt](graph-acceptance-closure-first.json)
- [Verified closure, passing retry](graph-acceptance-closure-retry.json)
