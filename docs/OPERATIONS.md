# Operator guide

## Start an agent session

Read the authenticated status endpoint. Wait for bridge state `ready`. A
driver health check only says the HTTP process is running; it does not prove
Firefox is connected. Ensure the intended container by exact name, then list
its tabs. Reuse an existing appropriate tab or create one and retain the actual
`tabId` returned by the API.

Container appearance is optional data on `containers.ensure`. For example,
use blue/fingerprint for ChatGPT 1 and orange/briefcase for ChatGPT 2. Calling
ensure twice returns the same cookie store. Two existing identities with the
same name cause an explicit error; do not choose by list position.

## Read and interact

Use `tabs.readText` for the current page and a specific CSS selector when only
one section matters. The result reports truncation. Use `tabs.eval` with
`probe: elements` to inspect the proposed target's tag, ID, role and label.
Selectors must resolve to exactly one element for clicks or typing.

`tabs.type` changes text but does not submit it. It uses the native value
setter for input/textarea and browser editing or DOM input for contenteditable
fields. It checks the retained result before reporting success. Password,
one-time-code, file and recognized credential fields are rejected.

For ChatGPT, inspect the live composer and send button first; selectors are
not permanently guaranteed by this project. Once the composer is verified,
type the authorized prompt, confirm the returned value, then call `tabs.click`
on the verified send button. That method calls the element's `.click()`
directly. Do not retry failed physical mouse events or rely on Enter. Confirm
the composer cleared and the sent message appears before counting it as sent.
Never send while a response is still running. Follow the operator's conversation
limits and cadence for ongoing ChatGPT work.

Do not automate login, password entry, authentication codes or account creation.
If the page requires login, the owner signs in once in that named container.

## Errors and recovery

| Error | Action |
| --- | --- |
| `BROWSER_UNAVAILABLE` | Inspect Firefox startup, policy install and managed secret; no command was sent |
| `CONTAINER_NOT_FOUND` | Ensure the exact intended name |
| `CONTAINER_AMBIGUOUS` | Resolve duplicate names deliberately; never guess a cookie store |
| `CONTAINER_MISMATCH` | Refresh the intended container's tab list |
| `TARGET_CHANGED` / `DOCUMENT_UNAVAILABLE` | Read the current page and select the target again |
| `ELEMENT_AMBIGUOUS` | Narrow the selector; no click should be inferred |
| `TYPE_NOT_APPLIED` | Inspect the real composer; no send is performed by type |
| `COMMAND_TIMEOUT` / `BRIDGE_DISCONNECTED` | Inspect whether the action already ran; do not replay blindly |
| `REMOTE_CODE_FORBIDDEN` | Use a packaged probe or fixed command; arbitrary JS is unsupported |
| `RESULT_TOO_LARGE` | Read a smaller section or reduce maxLength |
| `BUSY` / `QUEUE_FULL` | Wait for in-flight work; avoid creating a retry storm |

The extension reconnects automatically with bounded backoff. A driver or app
restart discards pending requests and never replays them. After restart verify
the same container IDs and fixture sessions before continuing a workflow.

## Verify separation without logins

Open `http://driver:8080/fixtures/session?slot=A` in ChatGPT 1 and
`http://driver:8080/fixtures/session?slot=B` in ChatGPT 2. Read each page.
Then navigate both tabs to `http://driver:8080/fixtures/session` without the
query and read them again. Each must still show its own `Cookie session` and
`Local storage` marker. The packaged storage probe reads only that fixed local
storage key. Run this again after app restart to check persistence.

These pages are internal diagnostics and contain no real account data. Their
composer can exercise DOM editing, but its success is not a substitute for the
real ChatGPT composer acceptance check.

## Updates, secrets and rollback

Changing extension code requires a new version and a newly signed XPI. Never
edit a signed archive. Validate and commit the exact signed artifact before
building the custom image. Runtime token changes do not require resigning;
update the shared managed secret through the vault, then restart both services
so Firefox rereads it.

Keep the API key distinct from the WS token. Do not display resolved environment
variables, print Compose configuration containing secrets, or send key values
in chat. Use the API client with a mounted secret file.

Use the [deployment guide](DEPLOYMENT.md) for rollback. Retain the previous
image digest and exact deployment settings. Never delete the existing home
volume, run `down -v`, or start a second Firefox against the same profile.

## Mode and screenshots

Use `tabs.getMode` with the exact container and tab ID to read the current
Chat/Work mode. On an idle tab, send `tabs.setMode` with `mode: "Chat"` or
`mode: "Work"` and require verified readback; use a new request ID for each
new operation. No model or thinking-effort change is implied. Do not switch a
running conversation or blindly retry a failed switch. Work availability is
controlled by ChatGPT and account/workspace entitlement.

After approved installation, screenshots require no toolbar click, active-tab
selection or time-limited grant. Firefox requires the broad `<all_urls>`
install-time host permission for native explicit-tab capture. Use only in
the dedicated managed browser with trusted authenticated controllers. The
command still accepts only an exact named container and an allowed-origin,
loaded, non-private tab; a loaded inactive tab is supported. It never
activates a tab or starts background monitoring. Request images only when
the visible content may be shared with the authenticated controller.

Example command (substitute the actual container/tab ID):

```json
{"cmd":"tabs.screenshot","container":"ChatGPT 1","tabId":12,"scale":0.5}
```

The result contains mimeType, JPEG dataUrl, CSS viewport and scale. Decode the
data URL locally if a file is required; do not log it or store private images
in GitHub. It captures only the visible page viewport, not browser chrome,
other tabs or the desktop. Screenshots of rendered credential fields or
embedded browsing contexts are refused. For SCREENSHOT_TOO_LARGE choose a
smaller supported scale. For SCREENSHOT_UNAVAILABLE or SCREENSHOT_CAPTURE_FAILED,
check the installed Firefox API/permission and loaded tab. For
SCREENSHOT_TARGET_CHANGED, inspect the target rather than repeating a stale
capture. Do not request screenshots of login pages. Native live acceptance
is required separately from mocked routing and DOM tests.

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

On first production deployment only, enable the ledger bootstrap opt-in for a
confirmed new dedicated volume. After status confirms successful initialization,
set the opt-in to zero for future deployments. Never enable it to repair missing
or corrupt history. See [First-start ledger bootstrap](DEPLOYMENT.md#first-start-ledger-bootstrap).

For controlled cutovers use the [read-only browser acceptance checker](DEPLOYMENT.md#read-only-browser-acceptance-checker). It consumes one ledger entry per successful phase, never mutates browser tabs, and requires quiesced clients.

The CLI prints the supplied or generated request ID before dispatch, escaping control characters. Every non-success command reply is conservatively treated as potentially ambiguous, even if a particular driver rejection was pre-dispatch: intermediaries may return unexpected errors. A failure envelope with HTTP 2xx is invalid. No automatic retry is performed. Status queries preserve their diagnostic exit semantics and JSON output; stderr distinguishes full, unavailable, and missing ledger diagnostics. Stop new commands on these warnings, preserve existing history, and investigate before resuming. No driver protocol or persisted state transition changes.

Acceptance refuses insufficient ledger headroom before any command dispatch: the before phase requires three remaining entries (two probes and at least one entry left afterward); after requires two. This deliberately prevents the checker from filling the ledger or accepting a cutover with no remaining capacity. Locally authored refusal reasons are printed on stderr, while raw transport and remote response details remain suppressed. These checks do not change the driver ledger or its state transitions.

Both status and acceptance use the same ledger diagnostics validator. Unknown states, inconsistent counters, nonpositive capacity, booleans masquerading as counts, and unavailable states without explicit null usage are invalid. Status keeps its query exit semantics and original JSON, but warns operators to stop dispatch; acceptance refuses invalid diagnostics before dispatch. Full includes usage at or above capacity, matching the driver's existing derived state. No persisted state changes.

For a machine-readable, non-consuming dispatch gate, run `python3 scripts/client.py readiness --minimum-remaining 100` with the existing protected HTTPS configuration. Choose a headroom threshold appropriate to the workload (default one). Exit zero requires a ready bridge, zero pending commands, valid available ledger and at least the requested remaining entries; otherwise exit nonzero. JSON remains the original status response. This is a point-in-time check, not a reservation or guarantee of command success, and it cannot resolve an ambiguous prior action: inspect actual state before resuming. Ordinary `status` retains diagnostic exit semantics. No driver protocol or persisted state changes.
