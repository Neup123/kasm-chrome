# Driver service

The Node service brokers one policy-installed Firefox companion extension. It
listens on private port 8080. Docker `EXPOSE` is metadata, not a published port.
Only `/agent-driver/v1/` is eligible for the configured HTTPS Traefik router;
the WebSocket and placeholder fixtures remain private to the Compose network.

## Configuration

| Input | Default file | Meaning |
| --- | --- | --- |
| `DRIVER_API_KEY_FILE` | `/run/secrets/driver_api_key` | Distinct random API key, 32 bytes or more encoded as base64url |
| `DRIVER_MANAGED_STORAGE_FILE` | `/run/secrets/driver_managed_storage` | Firefox native managed-storage JSON, containing `data.wsToken` and `data.wsUrl` |

The managed-storage manifest must identify `kasm-agent@chabad.gr`, use type
`storage`, and set `data.wsUrl` to `ws://driver:8080/ws`. The token must be
distinct from the API key. The service fails closed if either mounted secret
is missing or invalid. Secret contents, parser excerpts and file paths are not
included in startup failures.

## HTTPS API

Every API request requires the `X-API-Key` header. Browser `Origin` headers are
rejected; use a server-side HTTP client. CORS is not enabled. Keys are never
accepted in URLs. The API is synchronous: the POST finishes when the extension
replies or the command fails/times out.

| Method | Path | Result |
| --- | --- | --- |
| `GET` | `/agent-driver/v1/status` | Bridge state/version and pending command count |
| `POST` | `/agent-driver/v1/commands` | Direct command object; optional `id` and `timeoutMs` |
| `GET` | `/agent-driver/v1/openapi.json` | Authenticated OpenAPI definition |

`/healthz` is an internal container liveness endpoint; it intentionally does
not report browser state. It is not mapped by the public API router.

The POST body uses the shared `extension/protocol.js` contract. If `id` is
omitted the service generates a UUID. `timeoutMs` defaults to 15000 and accepts
100–60000. The driver overwrites any supplied `deadline` with its own epoch
millisecond deadline and removes `timeoutMs` before forwarding.

Replies use `{id,ok:true,result}` or
`{id,ok:false,error:{code,message}}`. A successful DOM dispatch is not proof
that the target application accepted an action; read back the resulting page
state before treating it as complete.

| HTTP status | Meaning |
| --- | --- |
| 200 | Successful reply, status or specification |
| 400 | Invalid JSON, fields, timeout, prohibited URL or arbitrary remote code |
| 401 | Missing or invalid API key |
| 403 | Browser-origin API request |
| 409 | Reused request ID |
| 413 / 415 | Oversized body / wrong content type |
| 422 | Extension reported a structured command error |
| 429 | Capacity reached; command was not dispatched |
| 502 | Invalid extension reply |
| 503 | Browser unavailable or transport lost |
| 504 | Command deadline exceeded |

## WebSocket and delivery guarantees

The extension connects to `/ws?token=…` with its native `moz-extension://`
Origin. The server requires the shared token, exactly one token parameter,
no other query parameters and an extension Origin. An Origin is not identity
proof; the random shared token authenticates the extension. A second
connection is refused and cannot evict the active browser.

The upgrade must also use the literal raw path `/ws`, Host `driver:8080`, and
no `Forwarded` or `X-Forwarded-*` headers. Traversal and encoded-path aliases
cannot escape the public API route into the private WebSocket, even if a
reverse proxy normalizes URLs differently. Private fixtures reject forwarding
headers as well.

The first message must be
`{type:"hello",protocolVersion:1,extensionVersion:"0.1.0"}` with the extension's
actual version. Only then can commands be sent. The server uses native WS
ping/pong and disconnects dead peers. JSON messages and HTTP bodies are bounded
to the shared 512 KiB limit; at most 32 commands may be in flight.

The bridge state has one writer, `transitionBridge`:

| From | To | Effect |
| --- | --- | --- |
| disconnected | handshaking | Attach one authenticated socket; start hello/heartbeat timers |
| handshaking | ready | Compatible hello received; clear hello timer |
| handshaking or ready | disconnected | Clear timers and peer; fail all pending commands |

Each command is created as `pending`. The single writer `finishCommand` moves
it to exactly one of `succeeded`, `failed`, `timed_out`, clears its timer,
removes it from pending work, logs metadata, and completes the HTTP response.
`TERMINAL_COMMANDS` is the single definition of final command states.

Accepted request IDs are retained for 15 minutes, up to 10000 entries. Capacity
exhaustion rejects new work instead of evicting replay protection. The memory
is reset on service restart. Use fresh IDs for genuinely new actions and never
automatically retry a mutation after a lost connection or timeout. Such a
command **may already have run**. Late responses are discarded; reconnection
never replays pending or completed commands. Deadlines prevent new execution
after expiration but cannot undo a DOM action that already started.

Audit logs contain bridge state or command ID, command name, duration, final
state and error code. They omit command bodies, selectors, container names,
page text, URLs, result data, query strings and error messages. Known secrets
are redacted even if accidentally used as a request ID.

## Placeholder fixture

`http://driver:8080/fixtures/session?slot=A` sets a benign `kasm_probe=A`
persistent HttpOnly cookie (one-hour lifetime) and a matching `localStorage.kasm_probe`. `slot=B` sets B.
Revisit `/fixtures/session` without `slot` to observe persisted state. The page
shows the cookie session in its text and has textarea/contenteditable inputs
plus a programmatic click target for local DOM verification. It never logs in
to a service. Fixture paths require Host `driver:8080` and are outside the
Traefik API route; the Host check is an extra guard, not a substitute for
private network routing.

## Verification scope

Run `node --test tests/driver.test.js`. The tests open real local HTTP and
WebSocket sockets and exercise auth, hello readiness, dispatch/correlation,
timeouts, duplicate IDs/connections, disconnect/reconnect, malformed replies,
limits, redacted logs and placeholder behavior. They do not establish a live
Kasm deployment, AMO acceptance, Firefox policy install, actual container
isolation, ChatGPT operation, Authelia routing or Docker volume preservation.

The service uses Node's maintained HTTP implementation and the maintained
[`ws` library](https://github.com/websockets/ws) for RFC6455 framing,
authenticated `handleUpgrade` and native heartbeat support. No custom
WebSocket framing or browser debugging protocol is implemented.

### Conversation controls (0.1.2)
 
All use the existing named container, tab ID, document token, deadline and replay
guard. No automatic approval or retry occurs. `tabs.setEffort` and
`tabs.approve` are restricted to https://chatgpt.com, not the fixture.
 
- `tabs.setEffort`, `effort: "Low" | "Medium" | "High"`: locate the composer,
  open the effort picker, drag the identified track and verify the composer
  label. No Pro selection. Unknown or ambiguous markup, or a label that does
  not change, fails explicitly.
- `tabs.approve`: omit `service` for read-only inspection, returning
  `found`, exact question and description text, and `approved:false`.
  For a grant, explicitly supply the exact service name (e.g. `"GitHub"`).
  The packaged action matches the question, opens the Approval options menu,
  checks the second item's exact full-conversation label, and verifies that
  the form disappears. It never activates Allow once, guesses a menu item, or
  grants an unrequested service. A timeout after activation is an unknown
  outcome; inspect before retrying. English UI wording is required.
- `tabs.key`, `key: "Escape"`, `"Enter"`, `"ArrowDown"`, or
  `"Ctrl+Shift+M"`: dispatch bounded synthetic keydown/keyup events on the
  target document's focused element. These are not trusted native input,
  cannot invoke browser-level shortcuts or guarantee default browser editing
  or form submission. The result reports dispatch and default prevention,
  not application acceptance. Password/file/credential inputs are excluded.
 
The effort geometry and approval markup are based on reported UI observations
and synthetic fixtures; no claim of real ChatGPT compatibility is made until
a separately authorized, isolated account acceptance check. The existing
signed 0.1.1 artifact remains historical and must not be used to build 0.1.2.

### Viewport inspection and coordinate controls (reference only)

The authenticated live gate is closed. These contracts are documentation, not
authorization to inspect a live page, send events, retry or use another
execution channel.

All three commands are restricted to the ChatGPT origin and use the existing
tab/document guards. Coordinates are CSS viewport pixels, not page-scroll
offsets or screenshot/device pixels. The
[shared protocol](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js#L137-L147)
requires finite coordinates in the inclusive range 0–32767 and a 32-character
lowercase hexadecimal inspectionId for clickAt. A point must also lie inside
the actual viewport.

- `tabs.mapInteractive`: read-only inventory of visible, enabled semantic
  controls and common role-less pointer/drag affordances whose rectangles
  intersect the viewport. It scans at most 10,000 elements and returns at most
  150 descriptors, with a truncation flag when a limit prevents continuing.
  It does not hit-test every mapped item. A visible mapped item is not proof
  that it is unobstructed, actionable, or the intended target.
- `tabs.inspectAt`: hit-tests x/y and checks connectivity, geometry,
  interactability, credential ancestry and the exclusion of nested browsing
  context targets. Returns inspectionId, x/y, viewport, element, ancestors and
  expiresInMs (30000). Each descriptor contains tag, role (explicit or inferred
  by the packaged mapping, possibly null), ariaLabel, text and rect. Labels
  and text are capped at 300 characters each; the chain is capped at 64
  descriptors including the target. It is not a complete DOM snapshot, full
  accessibility tree, screenshot, or application-state proof.
- `tabs.clickAt`: consumes the saved inspection at entry to the content
  handler, before checking its ID, URL, expiration, coordinates or target.
  It re-hit-tests the exact x/y, compares the target object's identity and
  the serialized bounded descriptor chain, then performs guarded synthetic
  pointer/mouse dispatch. The chain comparison does not establish identity
  of every ancestor node, every DOM attribute, text beyond the cap, or
  unchanged application state. Successful dispatch is not application
  acceptance.

#### Inspection lifecycle and error outcomes

The [inspection implementation](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L340-L347)
clears any previous inspection before hit-testing, even if the new inspection
fails. A successful inspection stores exactly one record in the document's
executor, including the target reference, URL, point, bounded serialized
chain and a 30-second expiration. mapInteractive does not create, refresh or
consume that record. The
[click handler](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L407-L418)
clears the record before checking it; even rejected clicks that reach this
handler consume it. Rejection by shared guards or protocol validation before
handler entry is distinct and does not prove that the record was consumed.

| Result or error | Meaning and evidence limit |
| --- | --- |
| Inspection result | A point was hit-tested and a bounded snapshot saved; no click or grant was activated. |
| INSPECTION_REQUIRED | No matching unexpired saved record for this URL; no pointer sequence in this handler. |
| POINT_NOT_INSPECTED | Coordinates differ from saved point; no pointer sequence; saved record consumed. |
| POINT_OUTSIDE_VIEWPORT / POINT_NOT_FOUND / HIT_TEST_UNAVAILABLE / FRAME_FORBIDDEN / CREDENTIAL_INPUT_FORBIDDEN | Hit-test guard rejects that operation at the check; if raised before dispatch no click sequence starts. Shared pointer checks can also run during a sequence. |
| POINT_TARGET_CHANGED | Target identity, bounded descriptor snapshot or hit-test no longer matches; before dispatch this prevents a click, but this code can also arise after pointer events have occurred. |
| dispatched:true, synthetic:true | Packaged event sequence returned successfully, not trusted native input, acceptance or a server-side result. |
| COMMAND_EXPIRED / TARGET_CHANGED / COMMAND_TIMEOUT / BRIDGE_DISCONNECTED | Execution may have been interrupted or the response lost; no rollback or no-effect guarantee. |

The pointer sequence rechecks the hit target before pointerdown and before
the final click. It releases on the original target in a finally block
after pointerdown. A changed target or deadline can interrupt a sequence
after events have already been emitted. A successful click does not guarantee
that default application behavior occurred. Do not replay a mutation or a
consumed inspection. No retry or live inspection is authorized while the
gate is closed.

No new host permission, arbitrary code, frame traversal, credential input,
automatic approval, replay or native privileged keyboard/pointer API is added.
Effort drag and approval reuse the same hit-test primitives. All events are
synthetic (isTrusted=false); real application acceptance remains NOT RUN.

#### Independently reconciled historical evidence

Retrieved the integration source at `fc1c636410f2bf1b7973ff7d612c77759ed3698b` and the final unsigned
candidate #19 at `fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d`. The complete coordinate-control block,
pointer helper, document guard, interactability and credential helper block,
ChatGPT origin/visibility helper block and text helper were compared exactly
and match across both refs. The shared protocol blob is identical
(`d149897d904ce57eb9f7cedc1b6ebe429de319d1`). This bounded equality is
not proof that all runtime behavior is identical.

Source: [baseline coordinate block](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/content.js#L244-L374),
[candidate coordinate block](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L300-L430),
[guard and request dispatch](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L632-L651).
The [four fixture definitions](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/extension-content.test.js#L276-L324)
were retrieved at both refs; the entire line range matches exactly. Each of
the four literal test names was matched once to a passing entry in both
[baseline-source validation job 140531948357](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [final candidate validation job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The baseline job checked out a test merge of draft #15 into integration;
the candidate job checked out a test merge of #19 into the same integration
commit. The logs show 73/73 and 108/108 passes respectively, zero failures
or skips. These are historical CI receipts, not newly executed tests.

| Fixture | Assertions inspected |
| --- | --- |
| Coordinate inspection and off-center sequence | Map returns one visible control, inspection identifies the child and button ancestor without events, exactly six synthetic events at the requested point, reused inspection rejected. |
| Changed, covered, uninspected and credential targets | Changed coordinates, changed text, overlay, credential field and out-of-viewport point reject; neither button click counter increments. |
| Fixture origin exclusion | inspectAt, clickAt and mapInteractive reject the internal fixture URL. |
| Interactive mapping | Includes a button and role-less drag track, excludes password and hidden controls. |

The lifecycle details for failed replacement inspections, invalid IDs,
expiration, the exact 64-descriptor cap and interruption timing are static
source interpretations, not separately executed fixture cases in this
reconciliation. The map fixture name mentions offscreen targets; the
offscreen rectangle assertion is in the first coordinate fixture. No live
geometry, real browser hit-test fidelity, application acceptance, signed
0.1.4 runtime or any of the eight deployed acceptance criteria is established.
No new test execution, signing, runtime verification, live request,
deployment or merge was performed.
