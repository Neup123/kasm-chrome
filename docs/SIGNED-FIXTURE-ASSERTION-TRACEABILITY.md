# Signed Release fixture assertion-to-receipt traceability

Scope: repository and existing GitHub Actions evidence only. This supplements
[#15](https://github.com/Neup123/kasm-chrome/pull/15), the [release record #12](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/RELEASE-ACCEPTANCE-EVIDENCE.md)
and [criteria supplement #28](https://github.com/Neup123/kasm-chrome/pull/28).
Those records already establish disposable restart/restore success. The
distinct gap here is the exact per-job assertion coverage, including which
checks were not repeated after restart and the equivalence of the two restore
harness revisions. This is not a new CI rehearsal or deployed acceptance.

## Immutable job and source binding

Retrieved job metadata and complete historical logs for all four jobs below.
Each job is completed with conclusion success. Checked the full checkout SHA
from the git log output in each job, not just the PR branch name. Retrieved
the executable harness and workflow source at each relevant immutable revision.

| Job | Exact checked-out commit | Observed scope |
| --- | --- | --- |
| [140411752357](https://github.com/Neup123/kasm-chrome/actions/runs/45971188640/job/140411752357) | fc1c636410f2bf1b7973ff7d612c77759ed3698b | Signed initial smoke, isolated topology and gateway fixture |
| [140511960304](https://github.com/Neup123/kasm-chrome/actions/runs/46000898359/job/140511960304) | ab9a59251e71b1da0186e7caa44b9c1475306f0c | Signed initial smoke and both disposable restarts |
| [140520386269](https://github.com/Neup123/kasm-chrome/actions/runs/46003376739/job/140520386269) | 48182d3a5799cc94f508207838a8ec484fb0c9fd | Initial smoke, both restarts and same-image restore |
| [140531948215](https://github.com/Neup123/kasm-chrome/actions/runs/46006819682/job/140531948215) | a398d56564f22f55ced6322b2956c24bbd305c47 | Repeat initial smoke, both restarts and same-image restore |

GitHub comparisons of each of the three #15 revisions against integration
return only the restart workflow, shell harness and evidence document as
changed paths. No extension, driver, committed XPI or metadata change.
The first job downloads the signed package from run 45965157214 and verifies
it; the other three use the committed signed package. All four logs report
the same XPI SHA-256 at initial verifier and image-build stages:
06daaffce4d70e47568a33bee00c15ab4df5231f754fee0ec9eefbee0deb3d46.
Each reports source_files_match=true, signature_entries_present=true and
cryptographic_trust_verified=false in the archive verifier. This last field
is not contradicted by later Firefox runtime signature-state observations:
they are different checks.

The [fixture JS](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/scripts/esr-smoke.js)
blob bad03f5b76d282249e634cd5f02a6da51ddeab67 is identical at all four
revisions. The three #15 metadata blobs are f01597d36de048cf9661deebccdb5a7e897bf00c.

| Harness file | Restart-only revision | Both restore revisions |
| --- | --- | --- |
| scripts/run-esr-smoke.sh | aff849d561e2b9567c3f501b5305e5565719759b | eab86ba443f5e509ce969e4fc144189605fa762c |
| .github/workflows/signed-release-restart-fixture.yml | 4513cc351dc4499fe6fbfd3dbf137126116d8105 | 5a4ae78a5697c0faedae572b2b072a6aabd7e88d |

The [baseline shell script](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/scripts/run-esr-smoke.sh)
exits successfully after signed installation; its later restart sequence is
ESR-only in that revision. The [restart-only script](https://github.com/Neup123/kasm-chrome/blob/ab9a59251e71b1da0186e7caa44b9c1475306f0c/scripts/run-esr-smoke.sh)
opts into signed restarts. The [restore script](https://github.com/Neup123/kasm-chrome/blob/a398d56564f22f55ced6322b2956c24bbd305c47/scripts/run-esr-smoke.sh)
and [workflow](https://github.com/Neup123/kasm-chrome/blob/a398d56564f22f55ced6322b2956c24bbd305c47/.github/workflows/signed-release-restart-fixture.yml)
are byte-identical across the two restore revisions by Git blob comparison.
Their workflow checks out the PR head, uses contents:read and disables
checkout credential persistence; it selects all three signed smoke flags.
The backup branch additionally checks CI/GitHub-hosted-runner environment
conditions. These are source guards, not an assurance against every
possible invocation or a permission to execute the harness elsewhere.

## Assertion coverage by historical phase

The following source conditions were read directly; success markers were
matched to the four retrieved logs. A marker after a sequence of assertions
is evidence of the asserted path completing, not independently printed raw
values for every condition. No new assertions were executed.

| Assertion or phase | Initial smoke (4 jobs) | After driver restart (3 jobs) | After Firefox restart (3 jobs) | After restore (2 jobs) |
| --- | --- | --- | --- | --- |
| Expected bridge version and ready | PASS | PASS | PASS | PASS |
| Unauthenticated status returns 401 | PASS | PASS | PASS | PASS |
| Distinct contextual identity IDs | PASS | Same IDs read back | Same IDs read back | Same IDs read back |
| Independent cookie and localStorage markers | PASS | PASS, no reseed | PASS, no reseed | PASS, no reseed |
| Type/click/placeholder readback | PASS | Not repeated | Not repeated | Not repeated |
| Synthetic Escape observable on fixture | PASS | Not repeated | Not repeated | Not repeated |
| Five ChatGPT-only commands reject fixture origin | PASS | Not repeated | Not repeated | Not repeated |
| Cross-context read rejection | PASS | Not repeated | Not repeated | Not repeated |
| Firefox addon active, expected version, signedState >=2, not disabled | PASS | No separate addon-state check | PASS | PASS |
| Changed relevant container start timestamp | Not applicable | PASS | PASS | Different container ID asserted instead |
| Same original CI profile mount | Fresh fixture | Checked before driver restart | Checked after Firefox restart | Distinct restored volume asserted |
| Checksum archive and restore | Not run | Not run | Not run | PASS; same image ID and original volume retained |

All initial addon-state output lines and all applicable post-browser-restart
and restored-profile output lines report version 0.1.3, active true,
signedState 2, appDisabled false, userDisabled false. Firefox version output
is 160.0.1 in all four jobs. This is historical actual Firefox behavior
inside disposable CI, not a local mock or a current deployed observation.

The JS fixture initially creates two named contexts, stores their two IDs
in the driver fixture file, seeds A/B markers and navigates to the bare
fixture URL to read both cookies and storage independently. The after-restart
branch reads the saved IDs, requires the existing names and matching IDs,
creates tabs at the bare URL and checks both markers. It returns before
initial typing, click, keyboard and negative control tests. Consequently
readback after restart does not prove that every initial command was rerun.
The placeholder click result is a fixture output, not ChatGPT message send.
The origin negatives cover approval, effort, inspectAt, clickAt and
mapInteractive; they do not prove positive actual ChatGPT acceptance.

The shell asserts the fresh profile mount identity, changed start timestamps
and expected profile files. Restore stops/removes the disposable browser,
archives the original read-only synthetic volume, checks SHA-256 and tar
inventory readability, refuses an existing restore volume, requires the
target initially empty, extracts with ownership/permissions preservation,
checks selected files and root UID, then recreates the browser. The new
container ID must differ, the image ID must match, the restored volume must
be mounted and the original volume must still exist. The bare-URL fixture
readback and addon-state check complete the restore phase. These assertions
prove same-image recovery of the selected synthetic state; they do not prove
every file was independently compared after restore, durable backup
retention, or image-version rollback. Archive bytes are not retained in
the historical log; no archive was newly retrieved or hashed here.

## Exact historical receipt summary

| Job | Initial signed addon state | Driver restart marker | Firefox restart marker | Restore completion marker |
| --- | --- | --- | --- | --- |
| 140411752357 | 09:09:10 UTC | Absent | Absent | Absent |
| 140511960304 | 12:43:36 UTC | 12:43:37 | 12:44:01 | Absent |
| 140520386269 | 13:01:22 UTC | 13:01:23 | 13:01:45 | 13:01:55 |
| 140531948215 | 13:25:11 UTC | 13:25:12 | 13:25:33 | 13:25:44 |

All timestamps above are from 2026-11-27 UTC, truncated to seconds.
The original gateway job separately reports isolated topology/no shared
resources or host ports, gateway rejection of unauthenticated access,
authenticated 0.1.3 bridge readiness and a fresh acceptance tab with
fixture=true at 09:09:20 UTC. These gateway observations were not repeated
by the three restart-only/restore jobs. No actual desktop observation is
claimed. The source/topology assertions and local gateway checks are not
external TLS observations.

## Eight deployed acceptance criteria

The [immutable verification matrix](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/VERIFICATION.md)
and #28 remain authoritative for deployed disposition.

| # | Criterion | Status | What historical evidence proves | Missing deployed proof |
| --- | --- | --- | --- | --- |
| 1 | Policy installation | NOT RUN | Signed 0.1.3 active in disposable Firefox Release, expected bridge | Actual installed version, signature state and ready bridge on deployed instance |
| 2 | Two named containers visible in desktop UI | NOT RUN | API identity creation and persistence | Desktop visibility, actual colors/icons and named contexts |
| 3 | ChatGPT tab in named context | NOT RUN | Fresh internal fixture tab in named context | Actual ChatGPT tab and container marker |
| 4 | Read/type/send | NOT RUN | Initial placeholder type/click/readback, Escape and negative origin guards | Real authorized composer and observable conversation send; real control acceptance |
| 5 | Reconnect after restart | NOT RUN | Changed disposable start timestamps, ready bridge and marker readback | Deployed restart and subsequent authorized command |
| 6 | Independent sessions | NOT RUN | Synthetic cookie/storage separation through both restarts and restore | Actual deployed test contexts and independent readback |
| 7 | Proxy authentication | NOT RUN | Internal gateway auth in original job | External TLS/port 1004 and actual authorized browser/driver routing; original production Authelia requirement is outside isolated scope |
| 8 | Rollback and volume preservation | NOT RUN | Disposable mount persistence and same-image recovery into fresh volume | Actual deployed mount, private backup restore, prior image/configuration rollback and post-rollback health |

These receipts concern disposable runners, synthetic sessions and the
signed 0.1.3 artifact; they cannot identify the current deployed process
or external infrastructure or prove actual ChatGPT behavior. Final #19
0.1.4 remains unsigned; none of these runtime receipts transfers to it.

Disposition: PASS for the bounded assertion-to-receipt reconciliation,
four exact checkout/job bindings and the identical executable restore
harness comparison. The signed fixture subcriteria previously closed
remain closed at their historical CI scope; this document does not
promote any deployed criterion. All eight are NOT RUN, not FAIL.
No new test, runtime verification, signing, live access, deployment,
manual workflow dispatch or merge was performed. The authenticated and
signing gates remain closed. No existing file is replaced.
