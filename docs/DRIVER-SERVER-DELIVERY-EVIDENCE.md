# Driver server authentication, command delivery and replay evidence

Repository-only supplement to [extension transport evidence #30](https://github.com/Neup123/kasm-chrome/pull/30).
That record deliberately did not revalidate the server-side contract. The
[existing traceability record](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/RELEASE-TEST-TRACEABILITY.md)
counts the driver tests; this supplement reconciles their assertions and
the distinct server-side readiness, admission, completion and replay boundaries.
It does not authorize requests to any deployed service.

## Immutable source identity

Retrieved integration fc1c636410f2bf1b7973ff7d612c77759ed3698b and final unsigned candidate fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d.
All six relevant source/test Git blob comparisons match:

| Path | Git blob |
| --- | --- |
| driver/server.js | 0bc3abd43898da91a349bdc54a39039453cfc413 |
| driver/config.js | 5e8c58c116562495ccd5634fe37550f01687721d |
| driver/fixture.js | d05a3925ba4726f5897dabc5cc223e656cfbae29 |
| tests/driver.test.js | a5e1b501af16dc80d2e6cbd4253b4ae5304773bc |
| extension/protocol.js | d149897d904ce57eb9f7cedc1b6ebe429de319d1 |
| package.json | 013cf39061336c3cebc8df39540f338699848152 |

Source: [server](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/driver/server.js),
[configuration](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/driver/config.js),
[protocol](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js).
Equality of these files does not establish signed candidate installation
or equivalence of the changed content script.

## Authentication and command admission

The mounted API key and managed WebSocket credential are distinct; the
loader validates format and configuration and compares credential digests
using timingSafeEqual. Startup exceptions are intentionally generic.
Format validation is not a measurement of real credential entropy.
The HTTP API requires its key, rejects Origin headers and query strings,
and routes literal paths. The internal health endpoint reports process
liveness only. The WebSocket upgrade has separate credential, origin,
private Host, literal path and forwarding-header checks. The extension
origin is not cryptographic proof of package identity. No credentials
or actual deployed configuration were accessed.

The existing bridge transition table permits disconnected -> handshaking
-> ready, and handshaking/ready -> disconnected. Only a compatible hello
with a numeric dotted extension version establishes ready. The version
is peer-reported: it is not checked against the signed artifact or a
signature inside this server. The server does not certify external TLS,
proxy isolation or the actual deployed extension by accepting a hello.

| Contract | Default source behavior | Limit |
| --- | --- | --- |
| Hello deadline | 5 seconds | Separate from extension socket-open deadline of 15 seconds |
| Heartbeat | 15-second ping interval; disconnect when previous liveness flag is false | Not an exact end-to-end outage detection bound |
| Request deadline | Server replaces supplied deadline; timeout default 15000 ms, allowed 100–60000 ms | No cancellation/undo of started actions |
| Admission | Ready peer, valid request, unused retained ID and capacity | Does not establish app execution |
| Pending limit | 32 | Source limit, not a 32-command stress-test result |
| Replay ledger | 10000 entries; 15-minute TTL from acceptance; expired pending IDs retained until no longer pending | In-memory, per server; no durable exactly-once guarantee |
| Body/WS limit | 512 KiB by default | Local protocol limit, not external proxy behavior |
| Capacity refusal | HTTP 429 BUSY before dispatch; no eviction of unexpired accepted IDs | Does not describe previously admitted commands |

The server-side seenIds ledger is distinct from the extension-side
received map (256 entries, pruning of finished entries by age or capacity)
described in #30. Both are in-memory. The server prunes expired IDs only
when not pending and checks duplicates before readiness and capacity.
A server restart discards its ledger. Reconnect alone is not a restart
of the ledger. Neither ledger establishes durable exactly-once effects.
No automatic mutation replay or alternate access is authorized.

## Completion and uncertain outcomes

The existing finishCommand function is the single writer for terminal
command outcomes. It requires a pending entry and valid terminal state,
clears the timer, removes pending work, emits metadata and attempts the
HTTP reply. A closed HTTP response may prevent delivery even when the
server records a terminal outcome. No new state machine is introduced.

| Outcome | What is established |
| --- | --- |
| 200 successful command | Matching pending ID and valid success envelope; peer result is forwarded, not independently verified app state |
| 409 DUPLICATE_ID | ID already accepted and retained; no new dispatch |
| 429 BUSY | This request not admitted/dispatched |
| 503 BROWSER_UNAVAILABLE | Peer not ready at admission; no new dispatch |
| 422 structured error | Valid failure envelope correlated to pending ID; does not establish no mutation |
| 502 INVALID_BROWSER_REPLY | Invalid matching reply fails command and disconnects peer |
| 504 COMMAND_TIMEOUT | Pending command finalized; may already have run |
| 503 BRIDGE_DISCONNECTED / BRIDGE_SEND_FAILED | Pending command fails after dispatch or send failure; outcome uncertain |
| CLIENT_DISCONNECTED | Internal 499 completion path when client closes before response; not a delivered HTTP receipt |

Unknown/late well-formed reply IDs are ignored, rather than correlated to
other work. The server sends no cancellation command on timeout or client
disconnect. A valid success envelope may describe a synthetic action,
and failure or loss of response may follow mutation. Neither establishes
actual ChatGPT send, grant or effort acceptance. No blind retry is authorized.

Audit logging uses locally constructed metadata and replaces exact known
credential strings before passing entries to the sink. It does not log the
command body or result in the reviewed paths. This is not a guarantee of
redaction in arbitrary external sinks, encoded variants, or response data.

## Historical test evidence independently reconciled

Retrieved [all 18 driver test definitions](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/driver.test.js)
at both refs and verified identical full-file blobs. Each literal test
name matched exactly one passing reporter line in each existing job:
[baseline-source job 140531948357](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [final candidate job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The logs identify test merges of #15 and #19 into the same integration
commit, respectively, 73/73 and 108/108 passes with zero failures/skips.
No new execution is claimed. These tests use actual loopback HTTP and
WebSocket sockets with a synthetic browser peer, not the deployed bridge.

| Fixture | Reviewed assertions |
| --- | --- |
| Secret loader | Valid synthetic mounts; malformed JSON fails without literal credential leakage; weak/equal values rejected |
| HTTP authorization | Missing/wrong key rejected; Origin rejected; no CORS header on rejection; authenticated disconnected status; query rejected; health liveness |
| WS authorization | Wrong credential/origin, duplicate and unexpected query fields rejected |
| Private upgrade routing | Selected path, Host and forwarding-header negatives; valid local round trip succeeds |
| Hello readiness | Command before hello unavailable; silent/incompatible peer closes |
| Round trip | Generated string ID, authoritative deadline bounds, timeoutMs removed, expected result and zero pending |
| Duplicate request | In-flight and completed duplicates return 409; one dispatch |
| Duplicate peer | Second peer refused; first still handles round trip |
| Timeout | 504, late response ignored, retained ID rejected, next request succeeds, two total dispatches |
| Disconnect | Pending work fails; replacement handles only new ID |
| Malformed reply | Invalid matching result yields 502; malformed JSON disconnects; selected log redaction |
| Unknown reply ID | Wrong ID does not resolve pending work; correlated error returned as 422 |
| Shared validation | Arbitrary JS, unscoped tabs, outside URL, extra fields, invalid JSON/content type/timeouts rejected |
| Limits | Oversized normal/chunked bodies rejected; configured replay capacity of one rejects second request |
| Audit | Synthetic keys, text, selector, container and selected sensitive values absent from logs; success metadata present |
| Fixture | Private Host, HttpOnly cookie attributes, supplied cookie readback, storage script text, CSP, invalid slot and public route rejection |
| Conversation controls | Effort/approval/key commands cross local transport; repeated IDs rejected, Pro rejected |
| Coordinate controls | Inspect/click/map commands cross local transport; repeated IDs rejected |

The test title about concurrent work limits does not prove that the
default 32-pending limit was saturated: the fixture overrides replay
capacity to one. The fixture script assertion checks script text, not
browser execution of storage. The round-trip assertion checks ID type,
not statistical uniqueness. The hello version in the synthetic tests
is 0.1.0, not observed installed release identity. TTL expiration,
heartbeat timing, client-close terminal path, send callback failure and
every protocol/error timing are source interpretations here, not separate
executed cases. The source documents the server contract without
claiming complete security or exactly-once execution.

## Deployed acceptance boundary

The eight original criteria from [immutable verification matrix #12](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/VERIFICATION.md)
and [supplement #28](https://github.com/Neup123/kasm-chrome/pull/28) remain:

| # | Criterion | Status | Missing deployed receipt |
| --- | --- | --- | --- |
| 1 | Policy installation | NOT RUN | Actual installed version, signature state and ready bridge |
| 2 | Two named containers visible in desktop UI | NOT RUN | Actual desktop identities, colors and icons |
| 3 | ChatGPT tab in named context | NOT RUN | Actual ChatGPT tab and container marker |
| 4 | Read/type/send | NOT RUN | Real authorized composer and observable conversation result |
| 5 | Reconnect after restart | NOT RUN | Deployed restart and subsequent authorized command |
| 6 | Independent sessions | NOT RUN | Actual deployed test contexts and independent readback |
| 7 | Proxy authentication | NOT RUN | External TLS and deployed browser/driver routing/authentication |
| 8 | Rollback and volume preservation | NOT RUN | Actual deployed mount, private backup restore, prior image/configuration rollback and health |

Local socket tests cannot establish actual external routing, deployed
restart, profile persistence or live application outcomes. Historical
disposable signed 0.1.3 evidence remains separately scoped; it does not
transfer to unsigned 0.1.4. All eight deployed criteria are NOT RUN, not FAIL.

PASS for the bounded server contract and historical test reconciliation:
six matching blobs, 18/18 names in each run, 36/36 matching receipts.
No new tests, runtime verification, signing, live access, deployment,
manual workflow dispatch or merge was performed. Signing and authenticated
live gates remain closed. This document adds one new Markdown file and
does not replace any existing file or the driver README.
