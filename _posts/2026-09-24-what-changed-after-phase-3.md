---
title: "What changed after Phase 3"
date: 2026-09-24 21:00:00 +0530
design: panes
scene: wipe
description: "The greedy allocator, the 0–100 grid and the gate that trusted the model are gone. What replaced them over four milestones, where the evidence for each change lives, and what is still missing."
---
# What changed after Phase 3

*The [first write-up]({{ '/building-aegisops-ai-phase-3/' | relative_url }}) describes AegisOps at
the end of Phase 3, and most of it no longer holds. This post goes through what replaced what, one
milestone at a time, and ends with what is still missing. For every claim about the current code,
the source of truth is
[docs/STATUS.md](https://github.com/Avnish1505/aegisops-ai/blob/main/docs/STATUS.md), which pairs
each one with the file or test that shows it.*

## Where it stood

In the August write-up a rule-based greedy engine allocated units to incidents placed at random on
a 0–100 grid. An optional LLM engine could propose a whole plan, and a validation step checked it
before an operator saw it. Bearer tokens were role names such as `operator`. Decisions and
approvals went into an `AuditLog` table that anyone with database access could edit without a
trace. The console was a single page with scenario controls, the grid and a results panel.

## Where it stands now

A field report now moves through this pipeline:

```mermaid
%%{init: {"theme": "base", "themeVariables": {"fontFamily": "Helvetica Neue, Arial, sans-serif", "fontSize": "15px", "primaryColor": "#FFFFFF", "primaryTextColor": "#141413", "primaryBorderColor": "#8A877D", "lineColor": "#5E5D59", "clusterBkg": "#F0EEE6"}}}%%
flowchart TD
    classDef check fill:#F4DCCF,stroke:#B5563B,color:#141413
    classDef human fill:#E3E9D9,stroke:#788C5D,color:#141413
    classDef store fill:#F0EEE6,stroke:#8A877D,color:#141413
    R["Field report in English, Hindi or Hinglish"] --> READ["Read: the model fills typed fields,<br/>each quoted from the report"]
    READ --> TRIAGE["Triage: an operator confirms the facts;<br/>severity comes from fixed rules"]
    TRIAGE --> PLAN["Plan: CP-SAT over OSRM road travel times"]
    PLAN --> VERIFY["Verify: pure checks on units, ETAs,<br/>coverage, optimality and the SITREP"]
    VERIFY --> DECIDE["Decide: a different person approves or rejects,<br/>with a reason code"]
    DECIDE --> COMM["Communicate: the model drafts SITREP and CAP text;<br/>numbers re-checked, nothing sent"]
    VERIFY --> LOG[("Record: hash-chained events,<br/>replayable decisions")]
    DECIDE --> LOG
    COMM --> LOG
    class VERIFY check
    class TRIAGE,DECIDE human
    class LOG store
```

The model reads reports and drafts prose. A CP-SAT solver allocates units on road travel times
between real places in Lucknow. Pure functions check every plan before a person sees it. A second
person approves or rejects it with a reason code, and every step is appended to a hash-chained log.

<figure class="shot">
  <img src="https://raw.githubusercontent.com/Avnish1505/aegisops-ai/main/docs/media/aegisops-console.gif" alt="The AegisOps console: priority queue and map, triaging a Hinglish report, the CP-SAT plan with verified ETAs, approval by a second person, and the audit trail" loading="lazy">
  <figcaption>The console on the fictional Lucknow flood exercise: the queue and map, triage of a Hinglish report, the plan with verified ETAs, approval by a second person, and the audit trail.</figcaption>
</figure>

| | August write-up | Now |
| --- | --- | --- |
| Allocation | Greedy rules, or an LLM proposing the whole plan | CP-SAT over OSRM road times. Greedy stays as a baseline and LLM allocation as an experiment arm |
| Checking | A gate that trusted the model's travel times and citations | 19 pure checks on every plan from every engine |
| Places | Random points on a 0–100 grid | WGS84 coordinates in Lucknow and facilities from OpenStreetMap |
| The model's job | Proposing assignments | Reading reports, turning an operator's note into one proposed constraint, drafting SITREP and CAP text |
| Identity | Role names as bearer tokens | JWTs with roles. The proposer cannot approve |
| Record | An editable `AuditLog` table | Hash-chained events and replayable decisions |
| Console | One page: scenario controls, the grid and results | Operations board, map, triage, plan review, audit and evals |
{: .then-now}

## M1: stop trusting the model

M1 began with things that were quietly wrong. Settings now come from `AEGISOPS_`-prefixed
environment variables. The Docker image ships the knowledge files and runs migrations on boot, and
JSON logs carry a real timestamp and level. The legacy `/simulate`, `/scenario` and `/health`
routes are gone, `advisory_confidence` was renamed `coverage`, and roles became one enum: viewer,
operator, approver and admin.

Then the two holes in the safety gate were closed and the gate itself was replaced.
[The gate that trusted the model]({{ '/the-gate-that-trusted-the-model/' | relative_url }}) tells
that part in full. In short:

- A CP-SAT solver from OR-Tools now allocates units. It minimises severity-weighted travel time
  plus a penalty for each unit of unmet demand. Operator constraints are typed as reserve, exclude
  or priority, and when a set of them cannot all hold, the solver names the infeasible ones
  ([ADR 001](https://github.com/Avnish1505/aegisops-ai/blob/main/docs/adr/001-solver-not-llm-for-allocation.md)).
- A verifier made of pure functions checks every plan, whichever engine produced it. It started
  with 18 checks. The 19th, which flags travel times that fell back to straight-line estimates,
  arrived with the road network in M2
  ([ADR 002](https://github.com/Avnish1505/aegisops-ai/blob/main/docs/adr/002-verifier-as-pure-functions.md)).
- Fault injection breaks clean plans one way at a time. All 13 fault classes were caught on all
  50 scenarios, 650 faults out of 650, and none of the 50 clean plans was blocked by mistake
  ([report](https://github.com/Avnish1505/aegisops-ai/blob/main/reports/fault_injection.md)).
- Every proposal, verification and disposition is appended to a chain of events in which each hash
  covers the one before. `GET /api/v1/audit/verify` reports the first broken link. It does not
  see everything from inside the database: catching the deletion of the newest event needs a head
  hash kept somewhere else
  ([ADR 003](https://github.com/Avnish1505/aegisops-ai/blob/main/docs/adr/003-hash-chained-audit-log.md)).
- Authentication moved to JWTs. Each decision records who proposed it, approving needs the
  approver role, and a proposer who tries to approve their own plan gets a 409
  ([ADR 004](https://github.com/Avnish1505/aegisops-ai/blob/main/docs/adr/004-separation-of-duties.md)).

## M2: real places and road times

Coordinates became WGS84 latitude and longitude everywhere: the domain, the API, the database and
the console. In PostgreSQL they are PostGIS `geography(Point,4326)` values, so distances come out
in metres.

Travel times come from OSRM's table service on the car profile, cached by input. If OSRM is down,
the planner falls back to straight-line estimates and marks the plan as degraded with a banner and
a high-severity check. The verifier re-checks every ETA against the stored matrix, to within the
larger of one minute and 5%.

Facilities are imported from a local OpenStreetMap extract of Lucknow district, never from
Overpass. The 2026-09-22 extract has 270 hospitals, 27 police stations and 3 fire stations. OSM
maps fewer fire stations than the district actually has, and OSM has no unit counts at all, so
units are stationed at these facilities by documented exercise rules. On top of them sits the
exercise: 20 fictional monsoon-flood incidents across Charbagh, Hazratganj, Aminabad, Chowk,
Aliganj, Gomti Nagar, Indira Nagar, Alambagh and Kaiserbagh, against 45 ambulances, boats, rescue
teams and fire units.

A worker now polls three hazard feeds: NDMA SACHET's CAP 1.2 feed, the USGS `all_day` earthquake
feed and the GDACS event list. It keeps the raw payload, dedupes on source and identifier, and
parses CAP with protection against hostile XML. A live run on 23 September stored 99 SACHET, 233
USGS and 95 GDACS alerts and rejected no CAP documents. The API lists the alerts, and since M3 the
console draws CAP alert areas on the map, but alerts do not become incidents yet.

`docker compose up` now brings up PostgreSQL 16 with PostGIS and OSRM on the Lucknow graph, and CI
runs every migration up, down and up again on PostGIS.

## M2: a smaller job for the model

The other half of M2 rebuilt how the model is used, on the idea that its output is a claim to be
checked.

There is one OpenAI-compatible client, pointed at NVIDIA NIM by default. Output is constrained by a
JSON schema and validated with Pydantic, and every call logs the model, prompt version, tokens,
latency and estimated cost. Tests record and replay the HTTP traffic from cassettes that store no
headers.

The model now has three jobs. The first is reading. A report in English, Hindi or Hinglish becomes
a typed incident candidate, and every field has to quote the report. A field whose quote is not in
the report, or whose number the quote does not state, is dropped and counted. Severity comes from
fixed rules, R1 to R9, and never from the model. Places are matched against a 1,819-entry Lucknow
gazetteer built from OSM.

The second is turning an operator's note into one typed constraint. It is shown for confirmation,
and the solver only uses constraints the operator sends back.

The third is drafting. From verified facts the model writes SITREP prose in ICS-201-style sections
and a CAP 1.2 alert. Every number is re-checked, a draft that fails says so, and CAP status is
always `Draft`. Nothing is published.

Evaluation got its own harness: 300 labelled reports (200 synthetic Lucknow reports in the three
languages and 100 HumAID tweets referenced by ID), 50 operator notes, 50 end-to-end scenarios and
100 OSRM scenarios for comparing LLM allocation with the solver. Results come with bootstrap
confidence intervals, and the scoring was checked against an oracle model that answers from the
gold labels. None of it has run against a live model yet.

Each decision is also one OpenTelemetry trace across requests, using the GenAI conventions and
exported to a self-hosted Arize Phoenix. The read step returns a W3C `traceparent`, the plan
stores it, and the decision and the drafts join it later.

## M3: a console built for review

The console was rebuilt along the lines of ISA-101, the high-performance HMI standard from process
control. The canvas is grey and colour appears only for what is abnormal: red for critical, amber
for high and magenta for blocked. Severity is always a shape, a colour and a word together, and a
test checks the text, control and alarm colours against WCAG AA contrast.

The operations board holds a priority queue, a MapLibre and deck.gl map with OSRM routes and CAP
alert areas, an inspector, and a live audit timeline over server-sent events. Plan review shows
ETAs from the stored matrix, the verifier's checklist, the difference from the solver's plan
without the operator's constraints, and any SITREP number that does not match the plan. Approve and Reject have the same size and weight,
both need a reason code, and approval has a confirm step. Triage highlights each field's quote in
the report and lists rule-based review reasons and likely duplicates. The audit screen checks the
hash chain and re-verifies stored decisions, and the evals screen renders only committed reports.
J and K move through the queue, A and R approve and reject, ⌘K opens a command palette and ? lists
the shortcuts.

Playwright runs the whole flow in CI: triage, plan, review, and approval by a second user. It
checks that Approve is reachable at 1440×900 and runs axe on every screen in both themes with no
WCAG A or AA violations.

M3 also set up a public demo. It is a sandbox that resets every hour, with two fixed identities
whose roles are set by the server, no model calls, and OSRM built from the committed Lucknow
extract. The API is configured for Railway and the console for Vercel. It is not deployed yet.

## M4: proof, and how much of it exists

M4 was about evidence, and the honest answer is mixed.

A user study comparing the old console with the new one is built. Each participant reviews two
sets of six plans, one set in each interface, in a counterbalanced order. In each set three plans
are clean and three carry one injected error: a wrong ETA, a unit that does not exist, or a SITREP
number that disagrees with the plan. The study records whether the reviewer takes the right
action, names the right reason, and how long it takes
([protocol](https://github.com/Avnish1505/aegisops-ai/blob/main/docs/USER_STUDY.md)). No sessions
have been run.

One
[ARCHITECTURE.md](https://github.com/Avnish1505/aegisops-ai/blob/main/docs/ARCHITECTURE.md) and
four [decision records](https://github.com/Avnish1505/aegisops-ai/tree/main/docs/adr) replaced the
old SRS, SAD, HLD and LLD, and STATUS.md pairs every claim with its evidence.

## What is still missing

The biggest gap is that no live model has been run. The reader, the constraint translator, the
drafts and LLM allocation have only met mocked or oracle models, so there is no accuracy, latency
or cost figure anywhere in the project. The comparison of LLM-direct allocation with the solver,
the question AegisOps was built to answer, is a harness without a result. Running
`evals/llm_vs_solver.py` with a key is the next step.

Beyond that:

- No user-study sessions have been run, so nothing is known yet about whether the new console
  helps people.
- Road times are free-flow. OSRM's car profile knows nothing about traffic, closures or water on
  the road, which matters for a flood exercise.
- Fault injection shows that each check does its job against mutators written alongside the
  verifier. It is not an adversarial evaluation.
- Ingested alerts are stored and shown, not turned into incidents.
- There is no real sign-in, only development and demo identities.
- Retrieval is keyword hashing, not semantic search.
- Nothing is multi-agent. `backend/agents/roles.py` holds data-only role descriptions.
- The public demo is not deployed.

## Running it

The [README](https://github.com/Avnish1505/aegisops-ai#quick-start) has the current steps. With
Docker, run `./scripts/osrm_prepare.sh` once and then `docker compose up --build`. Without Docker,
one detail trips people up: the environment defaults to production, and the server refuses to
start outside development with the published development key. Set
`AEGISOPS_ENVIRONMENT=development` in the same shell that starts the API.

```bash
python3 -m venv venv && source venv/bin/activate
pip install -r requirements-dev.txt
alembic -c backend/alembic.ini upgrade head
python -m backend.snapshot_seed
AEGISOPS_ENVIRONMENT=development uvicorn backend.main:app --reload --port 8000

# in a second terminal: the console on http://localhost:5173
npm ci && npm run dev
```
