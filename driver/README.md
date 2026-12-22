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
| `GET` | `/agent-driver/v1/status` | Bridge state/version, pending count and aggregate ledger availability/capacity |
| `POST` | `/agent-driver/v1/commands` | Direct command object; optional `id` and `timeoutMs` |
| `GET` | `/agent-driver/v1/openapi.json` | Authenticated OpenAPI definition |

`/healthz` is an internal driver-storage health endpoint. It returns 503 when
ledger capacity is exhausted or storage is unavailable; browser connectivity
is independent. It is not mapped by the public API router. Authenticated
`/status` stays HTTP 200 for successful diagnostic reads even if commands are
blocked; inspect `result.bridge.state` and `result.ledger.state` separately.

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

Accepted request IDs are durably reserved before dispatch, up to 1,000,000
lifetime entries in the private SQLite ledger. Capacity exhaustion rejects
new work instead of evicting replay protection. With the same ledger, restarts
cannot accept those IDs again. A receipt is not a successful outcome. Use
fresh IDs only for genuinely new actions and never automatically retry a
mutation after a lost connection or timeout. Such a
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

### Viewport inspection and coordinate controls

These three commands are ChatGPT-only. Coordinates are CSS viewport pixels,
not page-scroll offsets or screenshot/device pixels. The map returns up to 150
visible enabled semantic controls and common role-less pointer/drag affordances
(bounded labels/text and bounding rectangles; scanning capped at 10,000 nodes);
it reports truncation and is not a screenshot or guarantee of hitability.
Role-less controls are reachable with point inspection.

- `tabs.mapInteractive`: no extra fields; read-only visible control inventory.
- `tabs.inspectAt`: `x`, `y`; hit-tests with elementFromPoint and returns the
  element plus ancestors (tag, explicit role, ariaLabel, text, rect), viewport
  and an inspectionId. A new inspection supersedes the previous one.
- `tabs.clickAt`: identical `x`, `y`, and the returned `inspectionId`.
  The one-use inspection expires after 30 seconds and is bound to the document,
  URL, exact target, ancestry and geometry. Changed or covered targets fail.
  The action dispatches pointer/mouse events at the inspected point, not a
  center click or native browser input. Inspect the application's response
  before retrying; dispatch does not establish acceptance.

No new host permission, arbitrary code, frame traversal, credential input,
automatic approval, replay or native privileged keyboard/pointer API is added.
Effort drag and approval use the same hit-test primitives; the approval
options trigger is hit near its right edge and the verified conversation
menu item is hit-tested before activation. These are synthetic events
(`isTrusted=false`); isolated real application verification remains required.

### Chat/Work mode and native viewport screenshots

The shared protocol supports tabs.getMode and tabs.setMode (mode Chat or Work).
Both are ChatGPT-only and use the existing document binding; setMode changes
one verified option and requires UI readback. The command does not change
effort or send a prompt. Native tabs.screenshot returns mimeType, JPEG dataUrl,
CSS viewport and scale under the same authenticated API for an exact loaded
named tab, including inactive tabs, without a local gesture or activation.
Firefox requires the broader install-time all_urls permission. The runtime
origin/container/document guards and size bounds remain in force; the driver
enforces existing message-size and replay bounds. Screenshot bytes are not
audit-logged or persisted. See the [operator guide](../docs/OPERATIONS.md#mode-and-screenshots)
for permission rationale and failure handling. Signed/live acceptance is
not established by mocked API/DOM tests.

Production startup requires a dedicated mounted ledger. A new empty volume is
initialized only with `KASM_DRIVER_LEDGER_BOOTSTRAP=1`; existing valid history
reopens with either flag. Set the flag to `0` after initial acceptance. Missing,
foreign, interrupted or corrupt storage refuses startup; see the deployment guide.

### General input controls

- `tabs.focus` with `selector`: requires one visible, enabled, non-credential element and verifies document focus without scrolling.
- `tabs.hover` with `selector`: requires an unobstructed center inside the viewport; scroll first if needed. Emits synthetic pointer/mouse events, not native cursor movement or CSS :hover.
- `tabs.key` accepts an optional `selector` to require existing focus on that exact element. Space and Insert are supported in addition to the existing keys.
- `tabs.keySequence` accepts `keys` (1–16 supported chords) and an optional `selector`. Each chord dispatches down/up events; the sequence stops before the next chord if focus changes. Inspect the document after partial failure; do not blindly replay a sequence.

All commands retain named-container, origin and document/deadline guards. Synthetic keyboard events do not guarantee native editing or application acceptance.

### Rectangular screenshot commands

- `tabs.screenshotFullPage`: captures the document's root scrollable extent without scrolling or activating the tab. Nested scroll containers are not expanded; lazy content is not loaded by the command.
- `tabs.screenshotElement` with `selector`: captures the uniquely matched rendered element's bounding rectangle in document coordinates, including offscreen regions. This is a rectangular page capture, not an isolated rendering: overlapping elements may appear.
- Both accept the existing `scale` values and return the JPEG result plus the captured CSS-pixel `rect`. Geometry is measured before and after capture. Existing origin, container, sensitive-page, navigation, deadline and response-size guards apply. Excessive dimensions or area fail closed; try a smaller scale where appropriate.

Uses Firefox's native [ImageDetails.rect](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/extensionTypes/ImageDetails) API; no stitching, new permission or arbitrary caller-supplied rectangle. Unit tests cover geometry, routing and refusal paths; actual offscreen rendering requires browser verification.

### Page metadata and frame inventory

- `tabs.pageMetadata`: top-level page title, URL (without query or fragment), document readiness, language, content type, charset, viewport/document dimensions, scroll position, device pixel ratio and frame count.
- `tabs.listFrames`: up to 100 top-level embedding elements, in DOM order, including ID, name, title, source reference, sandbox/inline flags, bounding rectangle and visibility. Source URLs omit credentials, query and fragment; inline and unsupported source schemes return null. The response includes total and truncation.
- Frame inventory describes the embedding elements, not the live frame navigation tree. It never reads frame contents or executes commands in child frames. All existing tab and document guards remain in effect.


### Composing general DOM operations

Use the authenticated `POST /commands` API with the exact named Firefox
`container` and explicit `tabId`. Inspect the current document before acting;
selectors below are illustrative fixture selectors, not a supported site API.

- **Rename:** locate the exact item and its menu using `tabs.query` or
  `tabs.queryAll`, open it with `tabs.click`, select Rename, enter the new
  title with `tabs.type`, commit through the visible Save control, and verify
  the resulting title with `tabs.readText`.
- **Pin/unpin and archive/unarchive:** inspect the item's current state and
  available action, open its scoped menu, click the explicit intended action,
  and read back the resulting state. Do not blindly toggle or assume that a
  previous menu or selector is still valid.
- Use `tabs.waitFor` for asynchronous DOM changes. Reinspect after navigation
  or ambiguous outcomes. Mutating commands require fresh unique request IDs;
  do not retry an uncertain mutation under a new ID without verification.

### Extract decoded image pixels

Example command body:

```json
{
  "cmd": "tabs.extractImage",
  "container": "ESR test A",
  "tabId": 11,
  "selector": "#fixture-image"
}
```

The result contains `mimeType: "image/png"`, `encoding: "base64"`,
`base64`, `bytes`, `width` and `height`. Decode the base64 on the
authorized client, verify the byte length, and save it as a PNG if required.
The extension does not write a local file or fetch an arbitrary URL. The
result is a canvas re-encoding of decoded pixels, not the original file or
its metadata.

Exactly one connected, fully decoded IMG element must match the selector.
Limits are 4,000,000 decoded pixels and 300,000 PNG bytes. Missing, ambiguous,
invalid, unloaded, oversized or canvas-unreadable images fail with structured
errors; cross-origin canvas restrictions are not bypassed. All operations
retain the named-container, allowed-origin, document-token and deadline
checks. Do not export images without authorization or log image payloads.

The synthetic DOM tests cover rename, pin/unpin, archive/unarchive and
neighbor isolation, as well as image extraction dispatch and its error
paths. They do not establish compatibility with a particular live site's
menus or prove real-browser extraction of every image format.
