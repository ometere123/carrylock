# Expansion round submission

[Official form](https://openserv.typeform.com/to/jPamvEJA) · [Organizer instructions](https://www.openserv.ai/hackathon-2-expansion-round)

## X post

Attach the [MP4](https://carrylock.vercel.app/media/carrylock.mp4) directly to the post so the console footage plays on X.

> A valve disappears from the shift notes. Can the next crew restart? CarryLock still says HOLD. Two @openservai graphs split the work: agents and Jev read the notes; a deterministic Script checks closure evidence. Watch the zero-token closure run. https://carrylock.vercel.app/judge

## Form answers in display order

1. **Full name** — Enter the entrant name from the original submission.
2. **Email** — Use the address where you received the expansion invitation.
3. **Track** — Open Track.
4. **Original project name** — CARRYLOCK.
5. **Original submission email or X handle** — Use your original entrant email or handle.
6. **Current project name** — CARRYLOCK.
7. **How did you use Graph Sharding?** — We split shift-handover review into two hosted graphs. In Evidence Extraction, Agents read synthetic shift notes, Jev Decisions classify candidate observations and coverage, and Scripts check literal grounding and assemble the structured result. CarryLock independently checks quotations and equipment identities before passing observations to Obligation Continuity v3. Its single deterministic Script carries restrictions across omitted handovers, checks register evidence and confirmation authority, and returns obligation states and an advisory. A separate local engine checks those results. The recorded verified-closure run completed in one hosted step, 82 ms, with zero model tokens for reconciliation. Across 12 synthetic cases, strict agreement was 7/12 on first attempts and 9/12 using latest attempts, with zero unsafe false clears across 14 attempts. Qualified personnel retain operating authority.
8. **GitHub** — https://github.com/ometere123/carrylock
9. **OpenServ organization name** — Dele Alufe's Workspace
10. **Project URL** — https://carrylock.vercel.app/judge
11. **X post URL** — Paste the public status URL after posting the attached video.
12. **Additional project URL** — https://carrylock.vercel.app/proof
13. **Graph screenshot** — Upload [the actual completed continuity run](../public/media/continuity-run.jpg).
14. **Data collection** — No for the public synthetic judge demo. If the question refers to an OpenServ organization-level data-sharing setting, answer from that setting. The public app's behavior does not establish the organization's setting.
15. **Experience with SERV Graph Sharding** — The useful split was giving language interpretation to the extraction graph and closure policy to a hosted Script. The console let us trace 24 node visits in one extraction, then see the verified-closure reconciliation finish in one step with zero model tokens. Extraction was the bottleneck. Graph runs had lower strict agreement and higher median latency than our historical direct SERV runs. A documented per-node trace export and clearer pre-run reservation estimates would make this easier to diagnose and budget.
16. **Permission to quote feedback** — Entrant's choice.
17. **OpenServ updates** — Entrant's choice.

The announced closing date is December 15, 2026. Closing time and time zone remain unconfirmed. Publish the X post first and use its real URL in the form.
