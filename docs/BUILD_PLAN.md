# Kasm Firefox container driver

## Scope and acceptance

Build one persistent Manifest V2 extension, one internal HTTP/WebSocket driver,
one custom Firefox image, and one Docker Compose application. Preserve the
existing Kasm home volume, port 6901, browser domain, Authelia middleware,
header-injection middleware and disabled gzip setting. Use contextual identities
in the existing Firefox process. No profile creation, CDP, login automation,
unsigned release install, or public WebSocket/automation port.

The deployment acceptance record must separately cover: policy install on first
boot; two named containers visible; ChatGPT tab with container marker; read/type
and programmatic send; reconnect after app restart; placeholder-session isolation;
unauthenticated browser redirect to Authelia; recoverable previous deployment and
unchanged volume. Local tests do not satisfy these live gates.

## Components and fixed contract

- `extension/`: privileged background routing, fixed packaged DOM operations,
  managed configuration, bounded reconnect. Extension ID `kasm-agent@chabad.gr`.
- `extension/protocol.js`: canonical shared command constants and validation,
  consumed directly by the driver and loaded by the extension.
- `driver/`: Node HTTP + maintained `ws` library, API key, shared-token WebSocket,
  correlation, expiration, bounded queues, no automatic mutation retry.
- `firefox/`: unmodified Kasm startup inherited from the pinned base image;
  policy install from a local AMO-signed XPI.
- `scripts/`: deterministic packaging, signing, artifact verification, deployment
  preflight and live verification helpers. No secrets in source or artifacts.

Request: `{id,cmd,container,deadline,...}`. Reply:
`{id,ok:true,result}` or `{id,ok:false,error:{code,message}}`.
`deadline` is supplied by the driver (epoch milliseconds).
All `tabs.*` commands require an exact container name and explicit tab ID except
create/list. URL permission is restricted to `https://chatgpt.com/*` and the
private `http://driver:8080/*` origin. A tab's current container and URL are
checked again before each DOM operation.

The API prefix is `/agent-driver/v1`; WebSocket is `/ws` on private port 8080.
Only the API prefix may be routed by Traefik. The browser root remains behind
Authelia. The API additionally requires a distinct long random `X-API-Key`.

## Signing constraint

Mozilla's Add-on Policies prohibit executing remotely supplied code. `tabs.eval`
therefore exposes only packaged read-only probes (`page`, `elements`, `storage`)
and rejects arbitrary code with `REMOTE_CODE_FORBIDDEN`. This is a deliberate
limitation against an unrestricted JavaScript evaluator; it is not represented
as arbitrary JS support. AMO acceptance and review remain external gates.

## Secret provisioning

One native managed-storage JSON secret, `DRIVER_MANAGED_STORAGE`, contains
`name`, `description`, `type: storage`, and `data: {wsUrl,wsToken}`. Mount the
same Compose secret in Firefox at its native managed-storage path and in the
driver under `/run/secrets/`. The second secret, `DRIVER_API_KEY`, is mounted
only in the driver. Both originate in the secure vault. AMO credentials are
signing-only secrets and never enter runtime images or the extension.

## State transitions and writers

| Machine | States | Allowed transitions | Single writer | Terminal/side effects |
| --- | --- | --- | --- | --- |
| Extension connection | initializing, connecting, connected, waiting, blocked, stopped | initializing→connecting/blocked/stopped; connecting→connected/waiting/stopped; connected→waiting/stopped; waiting→connecting/stopped | transition | blocked/stopped are terminal; waiting schedules one capped jittered retry |
| Driver connection | disconnected, handshaking, ready | disconnected→handshaking; handshaking→ready; either active state→disconnected | transitionBridge | disconnect fails pending requests; duplicate peer refused |
| Command | pending, succeeded, failed, timed_out | pending→succeeded/failed/timed_out | finish helper | all final states clear timer and remove pending; accepted IDs remain reserved |
| Ledger provisioning | empty, marker reserved, valid, refused | empty + opt-in → marker reserved → valid; valid → valid on restart; any missing/corrupt/foreign state → refused | `openStartupLedger` / exclusive marker and DB creation | refused never overwrites; valid reopens; loss of whole volume is refused with opt-in off |
| Acceptance ledger | absent, accepted | absent→accepted before WS dispatch | SQLite reserve() transaction | accepted is terminal for ID reuse, not a command result; failure latches dispatch closed |

## Delivery sequence

1. Inspect baseline and upstream; record source selection and API contract.
2. Implement extension, driver, native policy image, secret mounts and tests.
3. Run real local HTTP/WebSocket tests, DOM tests, extension lint and XPI build.
4. Commit reviewable branch and open one implementation PR; do not merge.
5. Request AMO signing credentials through an available secure input channel only
   after the unsigned XPI is ready; obtain signed XPI and verify its identity.
6. Read live Coolify configuration, verify access and exact existing volume name,
   snapshot rollback metadata, build image, deploy via API, run all live gates.

## Build status

Source is prepared on `feat/firefox-agent-driver`. Signing and deployed
acceptance remain separate gates. Private deployment snapshots and environment
identifiers belong in the operational record, not this repository.

## Evidence boundaries

Local tests cover API auth, WebSocket protocol, timeouts, reconnect logic,
container dispatch, DOM operations and packaging. They cannot prove Firefox
Release signature acceptance, Kasm first boot, production ChatGPT behavior,
Traefik/Authelia settings, live volume persistence or rollback.

## Candidate mode and screenshot controls

The requested new mode is an external UI state, not a persisted driver state:
the shared protocol allows only Chat and Work; the packaged setMode transition
writer clicks once and confirms selected-state readback, while getMode reads
without mutation. Unknown/ambiguous markup cannot transition. Screenshots
use native Firefox captureTab with the required install-time all_urls host
permission and existing authenticated named-container/document routing. Remove
the temporary grant state machine. A command-local one-way invalidation flag
guards target navigation/removal/detach and is disposed in finally. No arbitrary
code, additional privileges, desktop/framebuffer access, automatic activation
or screenshot persistence. The broad browser permission is disclosed; command
scope remains restricted. The API schema, operator guide, AMO disclosure and
acceptance checklist are updated together. Real ChatGPT and signed native
image acceptance require the separately authorized isolated environment.

## AMO authentication diagnosis

Retain the protected signing environment, pinned web-ext client and extension
version. Add a read-only dispatch option that reuses its JWT signer; no signing
or artifact side effects in auth-only mode. Input normalization/validation
and an exact allowlisted remote-error classifier are shared with signing.
Both paths emit one fixed shape-only diagnostic before validation: classes,
raw/trimmed character counts, whitespace and format flags; no credential
characters, literal prefixes, hashes or fingerprints. No new state or
privilege is introduced.
The dispatch input is immutable: auth_only=true selects GET only, false selects
the existing signing path; both terminate on failure with no automatic retry.
The GET validates authentication/read permission, not upload policy. Tests
verify real local JWT construction with synthetic credentials and mock HTTP;
only a protected dispatch proves the actual AMO credentials work.

## Managed private ESR build path

For the dedicated private ESR stack, the previously tested ESR recipe is the
supported unsigned build path. Package reviewed extension source inside the
image build, verify payload identity and force-install the local XPI using the
existing derived ESR policy. AMO is not a dependency of this path. Retain the
signed standard Firefox Release recipe separately. Preserve the existing
ESR Compose service, volume, network, driver and credential contracts. No
state-machine changes. Disposable CI verifies native ESR install metadata,
unsigned archive bytes, authenticated bridge and restart persistence; live
Coolify upgrade and actual profile preservation require separate preflight
and runtime evidence. See docs/ESR-EXPERIMENT.md.

## Production ESR Compose parity

Production migration uses `docker-compose.esr.yml`, identical to the existing
production Compose except Firefox's build recipe. A structural and byte-level
regression guard prevents drift. Remove the image-level isolated APP_ARGS
value; only the isolated test Compose sets it explicitly. The existing native
ESR smoke uses the production home mount and inherited startup on a disposable
profile, checks the exact selected profile path, unsigned add-on and persistent
fixture identities after restart. No new state machine. Live profile
compatibility, routing, backup and migration are separate acceptance checks.

## Coolify ESR source-selection preflight

Validate read-back branch, exact immutable commit and Compose path against
reviewed checkout before starting production migration. Keep the Compose
parity contract unchanged. Reuse check-compose.py; no new state machine.
The check does not query Coolify, prove actual profile identity or execute a
cutover. The deployment guide requires separate backup and profile checks.

## Existing-profile selection guard

Use native Firefox -profile with an explicit relative home-volume path, not
an installation-specific default. Fail closed if missing, outside, symlinked,
incomplete or conflicting with APP_ARGS; no persistent state or registry write.
The disposable donor-copy smoke verifies migration selection independently
of fresh ESR initialization. Live Release compatibility and exact path remain
separate checks. Production topology parity allows only the ESR recipe and
required KASM_FIREFOX_PROFILE input.

## Explicit native downgrade control

KASM_ALLOW_DOWNGRADE=0 (default) retains Mozilla's native protection. Value
1 appends only --allow-downgrade to a validated existing profile launch;
no global override, arbitrary args or persistent state machine. Existing
selector and Compose parity checks extended. Disposable CI changes only
LastVersion on the synthetic copy to 160.0.1, compares no-opt-in and opt-in
startup, then checks original identities/data, bridge, active extension and
restart. No proof of real Release 160 database compatibility or live cutover.

## Container data compatibility before Firefox startup

Firefox 160.0.1 writes containers.json version 8; ESR 153.9.0 accepts version 6 and resets identities/deletes container data on unknown versions. Both exact source tags use cookie schema 17. See Mozilla ContextualIdentityService.sys.mjs and CookiePersistentStorage.cpp at FIREFOX_160_0_1_RELEASE and FIREFOX_153_9_0esr_RELEASE. The ESR image is limited to the reviewed 153 series. The explicit-profile selector validates the browser generation, SQLite schema metadata (no cookie rows), identity IDs and counter, private identities, and known fields. Schema 6 is read-only. With existing downgrade opt-in, schema 7/8 is translated to 6, restoring the known default label IDs, retaining all numerical IDs, names, icons and colors, and saving the original metadata in a private local file before atomic replacement. Nonempty site associations, policy containers, unknown versions/fields, missing identities or incompatible cookie schemas stop startup; do not bypass the guard. This deliberately does not pretend to support arbitrary future Firefox versions. No cookie export, storage remap, or session recreation. Take a consistent offline full profile backup before any version downgrade. CI uses synthetic version-8 metadata on ESR-origin session data and tests same original IDs and cookie/localStorage across conversion and restart with downgrade opt-in removed. It does not prove a real ChatGPT login or all newer storage formats; server-side session expiry is outside this guard. Already-deleted sessions cannot be restored by this code.

## Explicit planned ESR shutdown

Recent Firefox storage writes can be lost when a container is stopped abruptly. For a planned stop, quiesce all API clients and browser users, then run `bash scripts/planned-stop-esr.sh FULL_FIREFOX_CONTAINER_ID` on the authorized Docker host (obtain the full ID from the intended Compose project's Firefox service, and verify it before running). It checks the exact running container, invokes the installed local hook as UID 1000, and stops only that same container after verifying normal window close, exit code zero and absence of the selected Firefox parent. A hold in a private per-launch receipt directory prevents the Kasm foreground loop from immediately relaunching the browser. The foreground loop writes the exit receipt and the hook writes the hold: running → hold reserved → normal close requested → verified exit; any refusal or timeout after reservation leaves the hold and requires operator reconciliation. The host command never stops on a failed or missing receipt or changed container boot. Do not retry blindly, remove a hold while Firefox is exiting, close consent dialogs, or force a kill. Do not run with concurrent deploy/restart/launch operations. No automatic Coolify or Compose pre_stop wiring, privileged browser remote debugging, or public shutdown endpoint is added. Normal direct stops or crashes are not covered. The disposable acceptance fixture checks the same explicit production-shaped profile, refusal of a duplicate hold, a newly written marker, verified normal exit, and independent bare-URL readback after recreation in the original container IDs. Real ChatGPT login expiry and power loss are excluded. This adapts the already tested hooks from PR #74/#75 and explicit orchestrator from #76 rather than adding a second shutdown mechanism.

## Durable command acceptance

The driver reserves each accepted request ID in a private SQLite database before
sending any browser command. The only persisted fields are a SHA-256 ID digest,
acceptance timestamp and internal row number. Reservation is append-only:
absent → accepted, with a unique constraint, synchronous EXTRA rollback journal
and transactional commit. Accepted means the ID cannot be dispatched again,
not that the browser action succeeded. Missing, invalid, or uncertain storage
fails closed; no memory fallback or automatic repair. First-start initialization
is allowed only in an empty dedicated mounted volume with explicit opt-in.
The lifetime cap is 1,000,000 IDs (including reads); no automatic expiry or
pruning. Full ledger returns 429 BUSY. Never delete or recreate a ledger to clear
capacity or recover a failure. A new ID for the same action is not deduplicated.
No guarantee for previously accepted IDs from the old in-memory driver,
stale-restored/deleted ledger, storage loss, multiple hosts or actual external
outcomes. On 409 DUPLICATE_ID or an ambiguous timeout/disconnect, inspect actual
state rather than replaying under another ID. On 503 LEDGER_UNAVAILABLE stop
new work and investigate the existing volume; a restart alone is not repair.

## Driver readiness diagnostics and client correlation

Authenticated GET `/status` exposes `result.ledger` with `state`, `used` and
`capacity`. `available` and `full` are derived from the same SQLite sequence
and cap used by reservation; `unavailable` is latched on a failed storage
read/write and reports `used: null`. The latch has one writer and is terminal
for that process. `/healthz` returns 503 for full or unavailable storage; no
browser state, IDs, digests, paths or secret material are exposed there. Status
reads and rejected duplicates do not reserve IDs. HTTP 200 from `/status`
means diagnostics were returned, not that commands are safe to dispatch.
Keep the existing volume and investigate unavailable storage; full capacity
requires an explicit retention/upgrade decision, not ledger deletion. The
CLI generates and prints an ID before sending when omitted, preserves supplied
IDs, verifies successful command-response correlation, and warns that a
transport failure, HTTP 422 browser error (possibly partial execution), or
invalid response may have an unknown outcome. It never
retries or forwards a key to a redirect. Status reports diagnostics with a
successful query exit code independently of command readiness.

The production acceptance CLI reuses the authenticated transport in scripts/client.py. Its linear probe sequence is ready/baseline verified -> correlated read or exact duplicate refusal -> counter verified -> pass; any mismatch terminates without retry. Tests use synthetic responses and verify no browser mutation or private identity output. Runtime mount identity, restart and session continuity remain independent gates.

The CLI prints the supplied or generated request ID before dispatch, escaping control characters. Every non-success command reply is conservatively treated as potentially ambiguous, even if a particular driver rejection was pre-dispatch: intermediaries may return unexpected errors. A failure envelope with HTTP 2xx is invalid. No automatic retry is performed. Status queries preserve their diagnostic exit semantics and JSON output; stderr distinguishes full, unavailable, and missing ledger diagnostics. Stop new commands on these warnings, preserve existing history, and investigate before resuming. No driver protocol or persisted state transition changes.

Acceptance refuses insufficient ledger headroom before any command dispatch: the before phase requires three remaining entries (two probes and at least one entry left afterward); after requires two. This deliberately prevents the checker from filling the ledger or accepting a cutover with no remaining capacity. Locally authored refusal reasons are printed on stderr, while raw transport and remote response details remain suppressed. These checks do not change the driver ledger or its state transitions.

Native ESR CI runs the unchanged Python acceptance CLI before and after the existing dual-container recreation, through a disposable loopback TLS adapter with a one-day synthetic certificate trusted by the CLI. The adapter only permits status and containers.list, forwards actual HTTP codes and authenticated bodies to the real isolated driver, publishes no ports, and is never installed in production. The before receipt supplies the exact retained UUID and counter to the after check before any other commands. This proves native driver/Firefox interoperability and client HTTPS handling, not the production ingress certificate, reverse proxy, real account sessions or production volume identity.

The native Python acceptance fixture also checks the actual CLI's rejection of an untrusted disposable TLS certificate, an incorrect synthetic API key, and a deliberately incorrect baseline. Each negative control must fail, and authenticated status must show unchanged ledger usage. These checks exercise the existing client and driver, not production ingress or trust configuration.

Both status and acceptance use the same ledger diagnostics validator. Unknown states, inconsistent counters, nonpositive capacity, booleans masquerading as counts, and unavailable states without explicit null usage are invalid. Status keeps its query exit semantics and original JSON, but warns operators to stop dispatch; acceptance refuses invalid diagnostics before dispatch. Full includes usage at or above capacity, matching the driver's existing derived state. No persisted state changes.

For a machine-readable, non-consuming dispatch gate, run `python3 scripts/client.py readiness --minimum-remaining 100` with the existing protected HTTPS configuration. Choose a headroom threshold appropriate to the workload (default one). Exit zero requires a ready bridge, zero pending commands, valid available ledger and at least the requested remaining entries; otherwise exit nonzero. JSON remains the original status response. This is a point-in-time check, not a reservation or guarantee of command success, and it cannot resolve an ambiguous prior action: inspect actual state before resuming. Ordinary `status` retains diagnostic exit semantics. No driver protocol or persisted state changes.

The isolated native HTTPS acceptance fixture exercises the actual CLI readiness gate before and after dual recreation: exact remaining capacity succeeds, a threshold one above remaining capacity fails, and authenticated status confirms neither consumes ledger entries. The status JSON must match across both requests while clients are quiesced. This does not reserve capacity or test production ingress.
