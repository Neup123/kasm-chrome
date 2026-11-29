# Driver service

**Acceptance scope:** the authenticated live gate is closed. This guide is
reference documentation only; it does not authorize requests, mutations,
signing, deployment or retries. The signed integration source is 0.1.3;
separate draft #19 is unsigned provisional 0.1.4. The candidate-specific
behavior below is not present in the signed baseline.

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

### Conversation controls (introduced in 0.1.2)
 
All use the existing named container, tab ID, document token, deadline and replay
guard. No automatic approval or retry occurs. `tabs.setEffort` and
`tabs.approve` are restricted to https://chatgpt.com, not the fixture.
 
- `tabs.setEffort`, `effort: "Low" | "Medium" | "High"`: locate the composer,
  open the effort picker, drag the identified track and verify the composer
  label (or, in unsigned draft #19, the verified associated slider). No Pro
  selection. An already-selected supported value can succeed without a drag;
  unknown, ambiguous or unconfirmed values fail explicitly.
- `tabs.approve`: omit `service` for read-only inspection, returning
  `found`, exact question and description text, and `approved:false`.
  For a grant, explicitly supply the exact service name (e.g. `"GitHub"`).
  The packaged action matches the question, opens the Approval options menu,
  checks the unique second item's exact full-conversation label, then checks
  the original form/trigger for a DOM completion signal. It never intentionally
  selects Allow once or an unmatched service. A DOM completion signal is not
  independent proof of a server-side grant. See the approval outcome reference
  below. English UI wording is required.
- `tabs.key`, `key: "Escape"`, `"Enter"`, `"ArrowDown"`, or
  `"Ctrl+Shift+M"`: dispatch bounded synthetic keydown/keyup events on the
  target document's focused element. These are not trusted native input,
  cannot invoke browser-level shortcuts or guarantee default browser editing
  or form submission. The result reports dispatch and default prevention,
  not application acceptance. Password/file/credential inputs are excluded.
 
The effort geometry and approval markup are based on reported UI observations
and synthetic fixtures; no claim of real ChatGPT compatibility is made until
a separately authorized, isolated account acceptance check. The signed 0.1.3 integration artifact has recorded
disposable Firefox Release fixture evidence; it must not be reused with changed 0.1.4 candidate source.
See the [release evidence](https://github.com/Neup123/kasm-chrome/pull/12) and
[final unsigned candidate](https://github.com/Neup123/kasm-chrome/pull/19).

### Effort outcome and error interpretation (reference only)

The authenticated live gate is closed. This section documents source behavior,
not authorization to issue requests, retry errors, or use an alternate channel.
The signed integration baseline is 0.1.3; draft #19 is a separate unsigned
0.1.4 candidate and its additional behavior is not present in the baseline.

The [shared protocol](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/protocol.js#L119-L120)
accepts exactly Low, Medium or High as request values; other values are rejected
with INVALID_COMMAND. The [baseline implementation](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/content.js#L397-L438)
requires a known composer label before opening the picker and a matching
composer label after a drag. A generic trigger returns EFFORT_CURRENT_UNKNOWN
before opening. In the [candidate implementation](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L470-L546),
a generic trigger can open an explicitly associated popup and read the named
slider's supported value before deciding whether to drag. The current level
must not be inferred from its index or from the word Thinking. No new request
value or API field is introduced.

| Candidate result or error | What the source establishes | Outcome limit |
| --- | --- | --- |
| changed:false, verified:true | Exact supported current value equals requested level; no effort drag | Generic fallback may already have opened the picker; not a read-only operation overall |
| changed:true, verified:true | Guarded drag followed by exact supported composer label or same still-associated slider and matching value | Synthetic DOM readback is not live application acceptance |
| EFFORT_COMPOSER_NOT_FOUND / EFFORT_COMPOSER_AMBIGUOUS / EFFORT_PICKER_NOT_UNIQUE | Initial discovery rejects missing or ambiguous controls before opening; composer checks can also run again after generic popup opening | No drag in these pre-drag paths; popup state may differ if a later check failed |
| EFFORT_CURRENT_UNKNOWN | No exact supported value; generic association/value may be missing, unsupported or ambiguous | No effort drag; picker may have been opened for inspection |
| EFFORT_PICKER_AMBIGUOUS / EFFORT_PICKER_NOT_OPEN | Matching popup cannot be uniquely established or did not open as expected | No effort drag; opening events may already have occurred |
| EFFORT_TICKS_NOT_UNIQUE / EFFORT_GEOMETRY_UNVERIFIED / EFFORT_TRACK_NOT_FOUND / EFFORT_TRACK_AMBIGUOUS | Complete row, track or associated-slider ownership checks failed before drag | No effort drag; popup may remain open |
| EFFORT_NOT_APPLIED | Final requested level was not confirmed after dispatch; for example final Extra High or a closed popup with unchanged generic trigger | Mutation may have occurred; not evidence of rollback or unchanged level |
| POINT_TARGET_CHANGED / COMMAND_EXPIRED / TARGET_CHANGED or other shared pointer/document guards | Can interrupt dispatch or readback, not necessarily before mutation | Outcome unknown unless independently observed |
| COMMAND_TIMEOUT / BRIDGE_DISCONNECTED | Transport outcome alone cannot establish whether the action ran | Do not blindly replay a mutation |

The result object includes previous only on changed:true success. An unchanged
success has no previous field. The popup may remain open; the code does not
promise to close it. Pointer cancellation on interrupted drag is not an undo
operation. No error code authorizes a retry; when separately authorized to
operate in the future, inspect the actual state before deciding on any fresh
mutation. Do not retry or inspect the live channel while the gate is closed.

Source evidence: [composer discovery](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L224-L290),
[complete row geometry](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L431-L469),
[dispatch and final readback](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L504-L546),
and [shared document guards](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L15-L23).

**Evidence receipt:** retrieved the [17 generic and joint regression definitions](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/tests/extension-content.test.js#L551-L682)
and matched every literal test name to exactly one passing entry in [final CI job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The retrieved log shows GitHub's test merge ref e67a102 combining the exact
candidate head with integration, 108 tests, 108 pass, 0 fail, 0 skipped.
The 17/17 matching subset includes generic already-High with one popup opening
and no drag release, missing/unsupported current values, partial/unrelated
tracks with no drag, and failed readback after a recorded release. The joint
fixtures explicitly assert pointerdown and release counts. The table's other
error paths are source interpretations, not a claim that each possible timing
or error combination has an executed regression. No new CI, runtime or live
check was performed. Actual UI metadata, actual effort selection/readback,
signed 0.1.4 installation and all eight deployed acceptance criteria remain
NOT RUN. Signing and authenticated live gates remain closed.

### Approval outcome and evidence limits (reference only)

The authenticated live gate is closed. This section documents existing
behavior, not permission to inspect, open a menu, grant a service, retry, or
connect through an alternate channel. A future grant requires separate explicit
authorization for the exact service and dedicated conversation.

The [shared request contract](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js#L123-L126)
accepts an optional service string matching the bounded service-name pattern;
an omitted service is inspection only. The
[baseline approval implementation](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/content.js#L440-L503)
and [candidate implementation](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L547-L610)
were retrieved and compared as exact source blocks: both approval functions,
the clickSequence, clickElementAt and pointTarget helpers are identical across
the two refs. The protocol blob is also identical. This is a bounded source
comparison, not proof that all runtime behavior is identical.

| Result or error | Meaning and limit |
| --- | --- |
| found:false, approved:false | No matching visible approval form located. This does not establish that a previous grant succeeded or that no other prompt layout exists. |
| found:true, approved:false, question, description | Read-only discovery of the matched DOM prompt; does not open the menu or grant. |
| APPROVAL_AMBIGUOUS / APPROVAL_TEXT_NOT_FOUND / APPROVAL_TEXT_TOO_LONG | Discovery or prompt revalidation cannot establish the expected form/text; no grant selection at these checks. A menu may have opened if revalidation failed. |
| APPROVAL_SERVICE_MISMATCH | Exact normalized question does not match the requested service (optional final question mark); before opening or selecting a grant. |
| APPROVAL_MENU_ALREADY_OPEN / APPROVAL_MENU_AMBIGUOUS / APPROVAL_MENU_NOT_OPEN | Menu state cannot be established; no grant selection at these checks, but opening events may already have occurred. |
| APPROVAL_CHANGED / APPROVAL_OPTION_NOT_VERIFIED | Original prompt binding or unique exact second menu-item label failed revalidation; no grant item selected by these checks. |
| APPROVAL_NOT_CONFIRMED | Grant-item dispatch occurred, but expected DOM completion signal was not observed. Actual outcome unknown; no automatic retry. |
| found:true, approved:true, scope:conversation | The original form detached OR no matching open menu remained and the original trigger was not visible. This DOM signal is not proof of persistent service permission or server-side acceptance. |
| Shared pointer/document errors, timeout or disconnect | May occur during or after activation; do not infer no effect or replay blindly. |

The initial inspection and the later grant are separate requests. The request
contains the service, not an inspection ID or the earlier question/description
hash. A grant re-discovers its own initial prompt and rechecks its own original
form, trigger, alert, question and description after opening the menu. It does
not independently bind the grant to a previous inspection response or verify
the actual conversation identity beyond existing tab/document guards. The
operator's authorization must therefore not be inferred from a service name,
an earlier inspection or a disappeared form. The visible prompt should be
verified in the authorized conversation before a grant, only after the closed
gate is separately lifted.

**Executed historical fixture evidence, independently reconciled in this turn.**
The three approval test definitions and fixture blocks were retrieved at both
source refs and compared exactly. Each of the three names occurs exactly once
as a passing test in [baseline-source validation job 140531948357](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [final candidate validation job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The former checked out the test merge of draft #15 head
a398d56564f22f55ced6322b2956c24bbd305c47 into the integration baseline;
GitHub compare shows only a workflow, a fixture script and evidence document
changed, no extension or tests. The latter checked out the test merge of
final #19 into the same integration baseline. Logs report 73/73 and 108/108
respectively, both zero failed/skipped. These are existing jobs, not newly
executed tests.

- [Inspection, mismatch and grant fixture](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/extension-content.test.js#L168-L202):
  inspection returns exact question/description, counts [once, full, opened]
  = [0,0,0]; wrong service rejects; matching grant results [0,1,1];
  subsequent discovery returns found:false, approved:false.
- [Wrong second item fixture](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/extension-content.test.js#L203-L207):
  APPROVAL_OPTION_NOT_VERIFIED, counts [0,0,1], demonstrating that an error
  can leave the menu open without a grant.
- [Pointerdown/focus-trap fixture](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/extension-content.test.js#L312-L317):
  counts [0,1,1], including one menu opening despite the original section
  becoming aria-hidden.

The remaining result/error interpretations above are static source review,
not separately executed tests for every error branch. In particular no live
prompt structure, prompt change race, persistent grant, subsequent connector
operation, server-side permission state or real account outcome was verified.
All eight deployed acceptance criteria remain NOT RUN; no signing, runtime
test, workflow dispatch, live connection, deployment or merge was performed.

### Keyboard dispatch and evidence limits (reference only)

The signed baseline and final unsigned candidate share the same
[protocol](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js#L27-L27)
and [keyboard validation](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js#L128-L136).
Accepted named keys are Escape, Enter, ArrowUp, ArrowDown, ArrowLeft,
ArrowRight, Tab, Backspace, Delete, Home, End, PageUp and PageDown. Ctrl,
Alt, Shift and Meta may prefix a named key or an uppercase ASCII letter/digit.
A letter/digit requires at least one modifier; repeated modifiers, unsupported
keys and strings over 64 characters are rejected. The four examples in the
summary are not the complete allowlist.

The [baseline implementation](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/content.js#L504-L523)
and [candidate implementation](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/content.js#L611-L630)
have identical keyboard function source. The target is the current focused
element, or document.body if there is no active element; interactability
and the existing sensitive-field predicate are checked. The allowed internal
fixture origin can exercise synthetic keyboard events; it is not evidence
of real ChatGPT behavior. The shared document/URL/deadline guard still applies.
Keyboard credential checks apply to the selected target, not a guarantee of
recognition of all application-specific sensitive inputs.

| Result or behavior | Exact meaning |
| --- | --- |
| dispatched:true, synthetic:true | Synthetic keydown followed by keyup on the original target, not native input or application success. |
| defaultPrevented:true | The keydown dispatch returned false; the result does not report whether keyup was canceled. |
| defaultPrevented:false | The keydown dispatch was not canceled; this does not prove that a default action occurred. |
| INVALID_COMMAND | Request rejected by protocol validation (e.g. unsupported key or duplicate modifier). |
| CREDENTIAL_INPUT_FORBIDDEN | Selected target matched the sensitive-field predicate before key dispatch. |
| Shared guard, timeout or transport failure | Does not establish application state or authorize a retry. |

No explicit keypress event, native browser shortcut execution, text insertion,
form submission, focus change or successful application action is guaranteed.
The keyup is sent to the same object even if the focus changes; no separate
keyup readback is returned.

**Historical CI evidence, independently reconciled:** the keyboard function
was compared at the two immutable source refs, the shared protocol blob is
identical, and the [keyboard fixture](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/extension-content.test.js#L208-L217)
and [protocol test](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/protocol.test.js#L32-L42)
were compared across those refs and match (the complete protocol test file
blob matches). Each of the two literal test names was matched once to a
passing line in each of
[baseline-source job 140531948357](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [final candidate job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The former tests the #15 merge ref against integration, 73/73 passing; the
latter tests the #19 merge ref against the same integration, 108/108 passing.
Both report zero failed/skipped. These are existing results, not new runs.

- The keyboard fixture explicitly asserts the Ctrl+Shift+M keydown and keyup
  with key M, both modifier flags true, isTrusted=false, canceled keydown
  reported, and a password target rejected for Enter.
- The protocol fixture accepts Escape, Enter, ArrowDown and Ctrl+Shift+M,
  and rejects F12, bare M, repeated Ctrl, missing terminal key, unsupported
  terminal word and multiple terminal keys.

The remaining key allowlist, focus fallback, keyup cancellation semantics
and other modifier combinations above are static source interpretations, not
individually executed cases. Actual native/browser shortcuts, real ChatGPT
keyboard handling and application readback remain NOT RUN.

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
