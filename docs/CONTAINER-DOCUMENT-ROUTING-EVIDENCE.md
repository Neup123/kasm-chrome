# Named-container and document routing acceptance evidence

Repository-only supplement to [driver controls #27](https://github.com/Neup123/kasm-chrome/pull/27)
and [DOM outcomes #28](https://github.com/Neup123/kasm-chrome/pull/28). The earlier
[traceability record](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/RELEASE-TEST-TRACEABILITY.md)
counts routing tests but does not detail each routing assertion or distinguish
pre-dispatch rejection from uncertainty after browser API invocation.
This document closes that bounded contract/evidence gap. It is not a new
routing implementation or authorization for live activity.

## Exact source identity

Retrieved each file at integration `fc1c636410f2bf1b7973ff7d612c77759ed3698b` (signed 0.1.3 source)
and final unsigned #19 `fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d`. All four Git blob identities match:

| Path | Git blob |
| --- | --- |
| extension/core.js | 3a03491644edfb512ff1b3abc4cac6d3a5cdcd4a |
| extension/protocol.js | d149897d904ce57eb9f7cedc1b6ebe429de319d1 |
| extension/background.js | b9031b035e77e1f933d529967b386226b3622ee6 |
| tests/extension-core.test.js | 3245bc18984d68fb69cb0545ac99ef95861cf6ea |

The [background entrypoint](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/background.js)
constructs the existing router and passes it to the transport. The
[transport dispatch](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/transport.js#L130-L158)
supplies an ownership predicate comparing the originating socket with the
current socket and connected state. The [content guard](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/content.js#L15-L23)
checks document token, expected URL, allowed origin and deadline.
The four-file comparison above does not imply equality of the changed
content implementation or every runtime path.

## Router contract and evidence boundaries

Source: [identity and target checks](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/core.js#L26-L79),
[DOM dispatch](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/core.js#L81-L106),
[browser command handling and queue](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/core.js#L108-L180),
[protocol origin and request validation](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js#L54-L93).

| Operation | Exact source behavior | Does not establish |
| --- | --- | --- |
| containers.ensure | Exact-name lookup; create when absent, default blue/fingerprint; update only supplied differing color/icon; duplicate exact names reject | Desktop presentation, global uniqueness against external simultaneous changes, or account identity |
| containers.list | Returns name, cookieStoreId, color and icon for returned identities | A selected tab or GUI visibility |
| tabs.list | Queries the named store and filters returned tabs by exact store and allowed URL | Complete browser inventory, authenticated session, or future target stability |
| tabs.create | Requests browser tab creation with named cookie store and allowed URL; active defaults true | Finished navigation or independently verified post-create store; returned identity fields are derived from requested identity |
| tabs.navigate / tabs.close | Checks current tab/store/URL/pending navigation and live request before invoking browser API | Navigation completion, external application success, or independent closed-tab readback |
| DOM commands | Check target, inject only packaged protocol/content files into frame 0, verify returned binding URL/token, re-fetch target, recheck URL and live request, send to frame 0 | Atomicity across asynchronous browser APIs, native input, authenticated conversation identity or application acceptance |

Allowed origins are HTTPS chatgpt.com (no nondefault port) and internal
HTTP driver:8080. URL credentials are rejected. The router uses the
shared protocol, not an arbitrary source or URL command. Individual
ChatGPT-only DOM controls also apply their own content-origin restrictions.
No inference of real account identity from a container name or cookieStoreId
is justified. Regular named identities must match firefox-container- followed
by a positive integer; exact name comparison is case-sensitive.

All requests pass shared validation before queueing. The existing router
serializes admitted work with one promise chain, counts queued and running
work against maxQueue=32, and rejects excess with QUEUE_FULL. This is
per router instance, not a durable distributed lock or replay ledger.
Connection and deadline checks occur before starting and at explicit
boundaries before subsequent operations. The transport's ownership predicate
is checked by the router; it is not passed into the content executor.
Neither it nor the deadline provides cancellation/undo of browser calls
or DOM actions already started. Do not equate loss of connection with
proof that a mutation did not run.

| Error / outcome | Boundary |
| --- | --- |
| CONTAINER_NOT_FOUND / CONTAINER_AMBIGUOUS / CONTAINER_FORBIDDEN | Exact identity lookup rejected; no arbitrary store selected |
| TAB_NOT_FOUND / CONTAINER_MISMATCH / URL_FORBIDDEN | Target validation rejected at the relevant check; earlier packaged injection may already have occurred if this is a later validation |
| TARGET_CHANGED | Pending navigation, URL/binding mismatch or content guard rejection; pre-send check prevents that send, but the code alone is not a global no-side-effects receipt |
| CONNECTION_CHANGED / COMMAND_EXPIRED | Live guard rejected at a particular check; does not undo previously invoked browser operations |
| DOCUMENT_UNAVAILABLE | sendMessage rejected; not proof that the content action never started |
| INVALID_CONTENT_RESPONSE / DOM_ACTION_FAILED | Missing/invalid reply or reported content failure; not independent readback of action state |
| QUEUE_FULL | Router did not admit this request; does not describe already admitted work |

These are static source interpretations. They are not exhaustive tests
of every error branch, navigation race or browser exception. A document
token plus URL is a bounded document binding, not a persistent conversation
identifier. No retry or alternate execution path is authorized under the
closed authenticated gate.

## Independently reconciled historical assertions

Retrieved [all 11 router fixture definitions](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/extension-core.test.js)
at both refs and compared their full Git blobs. Extracted the literal
test names and matched each name to exactly one successful test line in
both [baseline-source job 140531948357](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [final candidate job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The logs identify GitHub test merges 8822716 (#15 head a398d56564f22f55ced6322b2956c24bbd305c47)
and e67a102 (final #19 head above), both into the exact integration commit.
They report 73/73 and 108/108 passes respectively, zero failed/skipped.
These were existing CI runs, not newly executed tests.

| Fixture | Reviewed assertions |
| --- | --- |
| Concurrent ensure | One create; identical returned cookieStoreId; requested icon update and retained green color |
| Ambiguous names | CONTAINER_AMBIGUOUS; no recorded browser mutation |
| Create/list exact context | Creation uses requested store; list returns only tab 11, excluding wrong stores and outside origin |
| Wrong context/default store/outside origin | CONTAINER_MISMATCH or URL_FORBIDDEN; zero recorded calls |
| Packaged DOM binding | Two packaged file names; expected token, URL, explicit deadline and returned fixture text |
| Navigation during injection | TARGET_CHANGED; no sendMessage recorded |
| Pending navigation/expiry/stale connection | Expected errors; zero recorded calls |
| Missing container/arbitrary code | INVALID_COMMAND and REMOTE_CODE_FORBIDDEN; zero recorded calls |
| Queued stale connection | Second command rejected after first releases; no removeTab recorded |
| Effort/approval/key routing | Wrong-store requests reject before recorded calls; accepted mock requests send to tab 11 with command and URL |
| Coordinate routing | Wrong-store requests reject; accepted mock requests send the intended command |

The mock browser supplies deterministic identities, tab data, document
tokens and responses. These tests establish the listed routing assertions,
not actual browser identity APIs, GUI colors, account separation, every
queue limit or cancellation timing, every possible navigation race, or
successful execution of the routed DOM operation. In particular, the
positive DOM routing fixture explicitly asserts the packaged file names,
token, URL and deadline; frameId=0 is a source fact, not an independently
asserted fixture outcome. The named-container and document routing
evidence does not promote the unsigned 0.1.4 candidate to signed runtime.

## Disposition

PASS for the bounded repository-only routing source and test-receipt
reconciliation (11/11 names in both runs; 22/22 receipts). The original
deployed acceptance matrix in [#28](https://github.com/Neup123/kasm-chrome/pull/28)
remains unchanged: all eight deployed criteria NOT RUN. In particular
actual named desktop identities, real ChatGPT tab/session separation,
deployed restart and actual application outcomes cannot be inferred from
mocked routing or disposable fixture evidence. Signing and authenticated
live gates remain closed. No new test execution, signing, live access,
deployment, workflow dispatch or merge was performed.

This supplement adds one new Markdown file. Existing documentation,
including driver/README.md and draft #27, is not replaced.
