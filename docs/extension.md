# Firefox companion extension

## Scope

`kasm-agent@chabad.gr` is a Manifest V2 extension with a persistent background
page. It uses one Firefox instance and named contextual identities. It does not
create profiles, invoke a debugging protocol, or automate login.

Firefox requires `<all_urls>` for explicit-tab native unattended capture.
This install-time privilege is broader than command scope: all tab operations
remain restricted by the runtime allowlist to `https://chatgpt.com` and
`http://driver:8080`. Container names are exact and case-sensitive. A duplicate
name is an error, never an arbitrary choice. The content entrypoint also
checks the origin before registering a listener.

The extension adapts FoxMCP's persistent WebSocket connection ownership,
stale-socket guards, and packaged content-message dispatch. See
[provenance](../third_party/foxmcp/NOTICE.md).

## Connection state transitions

All connection-state writes go through one transition function. No request is
replayed on reconnection.

| Current state | Event | Next state | Side effects |
|---|---|---|---|
| `initializing` | Managed configuration is valid | `connecting` | Open one authenticated WebSocket |
| `initializing` | Configuration missing or invalid | `blocked` | Log an error code only; await Firefox restart |
| `connecting` | WebSocket opens | `connected` | Reset retry delay; send extension handshake |
| `connecting` | Error, close, or connection timeout | `waiting` | Close/invalidate socket; schedule bounded backoff |
| `connected` | WebSocket closes | `waiting` | Invalidate socket; fail stale queued actions; schedule backoff |
| `waiting` | Retry timer fires | `connecting` | Open one replacement socket |
| Any nonterminal state | Extension is stopped | `stopped` | Cancel timers and close the socket |

`blocked` and `stopped` are terminal for that background-page lifetime. Managed
storage changes require Firefox restart. Backoff starts at one second and caps
at thirty seconds, with jitter. Browser WebSocket handles server ping/pong.

## Managed configuration

`browser.storage.managed.get()` must return:

```json
{
  "wsUrl": "ws://driver:8080/ws",
  "wsToken": "<supplied by the secure runtime secret mechanism>"
}
```

The URL is fixed, and tokens must contain at least 43 characters. The token is
never part of the XPI, image, source, browser page, or extension logs. The
extension adds it as the WebSocket `token` query parameter. Do not enable
WebSocket request-URL logging.

Firefox's supported native managed-storage mechanism can provide this object
from `/usr/lib/mozilla/managed-storage/kasm-agent@chabad.gr.json`. That runtime
file wraps it as `{name, description, type: "storage", data: {...}}`. An
enterprise `3rdparty` policy is another supported provisioning mechanism.

## Safe script execution

The background page injects the packaged `content.js` file, receives a unique
document token, checks the tab/container/origin again, and then sends a fixed
operation to that document. The listener checks the sender, document token,
current URL, origin, and request deadline before acting. An intervening
navigation fails rather than performing an action in the wrong document.

Incoming WebSocket messages and serialized replies are bounded by their UTF-8
byte length. An oversized reply returns `RESULT_TOO_LARGE`, so an agent can
request a smaller text selection without replaying the preceding operation.
`tabs.eval` with `probe: "storage"` reads only `localStorage.kasm_probe` on the
internal fixture origin; it never returns cookies or other storage entries.

CSS selectors must match exactly one element. Clicks call the verified DOM
element's `.click()` method. Typing into inputs and textareas uses their native
value setter and dispatches input/change events. Contenteditable fields use an
editable selection and `insertText`, with a DOM/event fallback. Typing is
verified against the resulting field value; it does not itself submit a form.
Use a separate `tabs.click` on the verified send button to submit.

`tabs.eval` is deliberately a set of packaged read-only probes, not arbitrary
JavaScript execution. A `code`, `script`, or `expression` argument fails with
`REMOTE_CODE_FORBIDDEN`. This keeps executable code inside the signed XPI.
Mozilla signing/review acceptance remains an external verification gate.

## Verification boundaries

Unit tests exercise routing, container isolation, duplicate names, stale
documents, deadlines, selectors, typing, and WebSocket reconnection. Mocked
WebExtension APIs and a DOM test environment do not prove AMO signing, Firefox
enterprise installation, Kasm startup, actual ChatGPT composer behavior, or
Traefik/Authelia configuration. Those require the live acceptance run.

## Official references

- [Persistent background pages](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background)
- [Contextual identities and required permissions](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/contextualIdentities)
- [Host permissions and tab metadata](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/permissions)
- [Packaged script injection](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/executeScript)
- [Managed-storage manifest format and Linux path](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_manifests)
- [Managed storage requires restart](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/managed)
- [Mozilla add-on policies](https://extensionworkshop.com/documentation/publish/add-on-policies/)
- [Data collection declarations](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/)

References checked on 2026-11-22.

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

## Fresh-composer effort identification (unsigned 0.1.4 candidate)

When the visible editor has an explicit form or composer test-ID wrapper but the effort control is not inside that wrapper, the driver can check the same bounded local ancestry already used for accessible composers. Beyond the explicit wrapper, only a uniquely identified button with an explicit effort aria-label is accepted. A bare level label, another editor, ambiguous controls, a different form/dialog, or a conversation landmark cannot be used to guess the trigger. The existing current-level verification, hit-tested drag and resulting composer-label verification remain unchanged; an unknown current level is not guessed. See [fresh-composer evidence](FRESH-COMPOSER-EFFORT-EVIDENCE.md). No authenticated ChatGPT acceptance is established by these fixtures.

## Three- and five-tick effort identification (independent unsigned candidate)

The supported API levels remain Low, Medium and High. The complete visible label row must establish three or five distinct horizontal leaf labels, with the three supported labels contiguous and ordered. Additional labels are geometry only; never select them or infer their meaning. A partial track spanning only the supported subset is not sufficient. Current and final labels must exactly identify a supported level, not contain a matching word (Extra High is not High). Unknown, ambiguous, interleaved or unverified layouts fail closed. See [five-tick evidence](FIVE-TICK-EFFORT-EVIDENCE.md). No live UI layout or signed candidate acceptance is established.

## Combined unsigned candidate

The two identification corrections are evaluated together in [combined effort evidence](COMBINED-EFFORT-EVIDENCE.md). The common API remains unchanged. Prior individual evidence applies to its exact source, not automatically to the combined tree. No signing or live acceptance is authorized.

## Generic Thinking effort label (combined unsigned candidate)

When the uniquely identified composer control displays only Thinking effort or Effort, no default is assumed. The fallback requires exactly one explicit aria-controls ID, a unique associated open effort popup, and one visible named slider with an exact supported aria-valuetext (Low, Medium or High). A supported value is required before any drag; the verified track must belong to that slider. An unsupported or conflicting trigger label never uses this fallback. The same level returns an unchanged verified result. After a drag, only an exact composer label or the same still-associated slider's exact value confirms success. A closed popup and unchanged generic label are not proof; do not retry an uncertain mutation automatically. Missing, unsupported or ambiguous evidence fails closed. This is a synthetic fixture contract, not verified live markup. See [generic effort evidence](GENERIC-EFFORT-EVIDENCE.md). No signing, runtime verification or deployment is authorized.

## Mode and native screenshot candidate (unsigned)

Mode is an externally owned UI state, not a driver preference or a model choice.
The only supported values are Chat and Work, defined by the shared protocol.
The driver never chooses Pro, changes effort, submits a prompt or stops a run
as a side effect of selecting mode.

| Observed mode | Requested mode | Action / verification |
|---|---|---|
| Chat | Chat | No write; exact selected-state readback |
| Work | Work | No write; exact selected-state readback |
| Chat | Work | One verified hit-tested option click; require Work readback |
| Work | Chat | One verified hit-tested option click; require Chat readback |
| Unknown/ambiguous | Either | Reject; do not activate an option |

`tabs.getMode` reads the explicit accessible group (tablist, radiogroup or
pressed-button group) or a Mode: Chat/Work menu trigger. A menu must be linked
by unique aria-controls and its two radio items must agree with the current
trigger before switching. Exact labels and selected attributes are mandatory;
unrelated navigation, dialogs and conversation content are excluded. Unknown
markup, conflicting labels, extra options, changed document or unverifiable
readback fails closed. These contracts are tested with synthetic DOM; actual
ChatGPT UI and account eligibility remain live acceptance gates.

### Unattended native screenshot

`tabs.screenshot` uses Firefox's native `tabs.captureTab(tabId, options)`.
Mozilla documents `<all_urls>` as mandatory for this API, whereas
`captureVisibleTab` without it requires an explicit user gesture granting
`activeTab` and only captures the active tab. The required host permission
is thus the minimum supported native API permission for unattended, exact
tab capture. It is intentionally the sole host pattern in the manifest;
`activeTab` and the toolbar action are removed. A narrower origin-specific
manifest cannot authorize this API. Enterprise installation must authorize
the expanded permission; it is not silently acquired by a remote command.
Install only in the dedicated managed browser. Firefox itself gives the
extension broader host access, so application-level checks and code review
are important; they are not a browser-enforced narrow host grant.

There is no persistent screenshot state, grant, timer or recurring capture.
An authenticated, validated screenshot command alone starts a single capture.
One command-local invalidation flag transitions from valid to invalidated
when the target starts loading, changes URL, is discarded, removed or
detached; the flag cannot reset within that command. Listeners are removed
in finally on all outcomes. The exact cookie store, allowed origin, tab ID,
loaded/non-private status and bound document token are verified before and
after native capture. Same-URL reloads or document replacement cannot
authorize an old document. Firefox's onReplaced is a no-op; the document
token and tab checks, not that event, guard replacement. Other-tab activation
does not invalidate an explicit-tab capture and capture never activates a
tab. Changed viewport geometry, rendered credential fields, embedded browsing
contexts, expired commands or a lost connection discard the image.

Native screenshot captures the specified tab's viewport (including a loaded
inactive tab), not browser chrome, the desktop or a full-page image. Allowed
scales are 0.25, 0.5, 0.75 and 1 (default 1), with JPEG quality 70, a
16-megapixel CSS viewport/scale bound and the existing 512 KiB transport limit.
Pixel data is returned only to the authenticated requesting controller; it
is not persisted or logged. These checks are not a comprehensive content
redactor: request only appropriate visible content. The viewport is in CSS
pixels, not guaranteed to match JPEG pixels at every browser zoom.

References: [captureTab](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureTab),
[captureVisibleTab](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureVisibleTab),
[activeTab](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/activeTab_permission),
[ImageDetails](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/extensionTypes/ImageDetails).
Synthetic DOM and routing tests alone do not prove native Firefox capture,
signed installation or live ChatGPT acceptance.
