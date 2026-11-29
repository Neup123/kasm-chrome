# Extension transport lifecycle and delivery evidence

Repository-only supplement to [routing evidence #29](https://github.com/Neup123/kasm-chrome/pull/29).
The earlier [test traceability record](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/RELEASE-TEST-TRACEABILITY.md)
counts transport tests; this record reconciles their exact assertions and
distinguishes browser-side startup, reconnect and duplicate bookkeeping from
driver-side readiness and delivery guarantees. No existing file is replaced.

## Source identity

Retrieved integration fc1c636410f2bf1b7973ff7d612c77759ed3698b and final unsigned candidate fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d.
The following five Git blobs match at both immutable refs:

| Path | Git blob |
| --- | --- |
| extension/transport.js | 041c5698c039e30d062206308aa7d588c4ee76d5 |
| tests/extension-transport.test.js | 4885b3c574e07732db3418ddfb66b96c46f2b97b |
| extension/protocol.js | d149897d904ce57eb9f7cedc1b6ebe429de319d1 |
| extension/background.js | b9031b035e77e1f933d529967b386226b3622ee6 |
| extension/core.js | 3a03491644edfb512ff1b3abc4cac6d3a5cdcd4a |

## Lifecycle and delivery contract

Source: [transport implementation](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/transport.js),
[router](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/core.js),
[protocol](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js).
The existing transport transition table is the source of truth; no new
state machine is introduced here.

| Area | Source behavior | Limit |
| --- | --- | --- |
| Startup | Managed configuration read; invalid/missing configuration blocks without a socket or timer | Does not establish current deployed configuration |
| Transient startup exception | Six total attempts with five delays of 1, 2, 4, 8, 15 seconds; 30 seconds scheduled delay excluding execution time | Not a 30-second wall-clock guarantee; a stalled managed read is not covered by this exception retry |
| Normal reconnect | Exponential jittered delay clamped to 1–30 seconds; attempt counter resets on socket open | No finite total reconnect-attempt limit in this path |
| Socket open timeout | 15 seconds while connecting | Not the server's hello-acceptance deadline |
| Connected | Current socket opened and hello is emitted using manifest version | Does not mean server accepted hello or driver reports ready |
| Ownership | Old socket invalidated before close; stale callbacks and replies rejected by ownership checks | Does not cancel a browser operation already started |
| Stop | Nonterminal state transitions to stopped, timers cleared, socket invalidated and config cleared | Blocked is already terminal; stop is a no-op there |
| Input/output size | 512 KiB UTF-8 encoded message limit; oversized/nonstring or malformed incoming message triggers reconnect; oversized serialized response becomes RESULT_TOO_LARGE | A rejected response is not proof the underlying operation failed |
| Duplicate bookkeeping | Map of received IDs, including unfinished work, maximum 256; finished entries pruned when age from receipt exceeds 120 seconds or capacity is reached | Not a durable exactly-once ledger or guaranteed minimum retention window |
| Router capacity | Separate maxQueue=32 limit in actual router | Transport mock accepting 256 outstanding requests is not actual browser concurrency |

The [driver guide #27](https://github.com/Neup123/kasm-chrome/blob/dd2720d2ad705820d89748740014c1bbd83add82/driver/README.md)
describes the separate server-side 15-minute/10,000-ID ledger. That
documented server contract is not the browser-side map and is not
independently revalidated here. The transport map is retained across
reconnects in the same instance, but not a fresh extension instance.
Capacity-based pruning may remove finished IDs earlier than the age limit;
unfinished entries are not pruned by that rule. A duplicate still present
is rejected without a second router dispatch. No automatic replay is
performed by this transport. These facts do not authorize a retry or
establish exactly-once effects across processes, restarts or all timings.

The router receives an ownership predicate for the originating socket.
A stale result is not forwarded to a replacement connection. However,
loss of a reply, RESULT_TOO_LARGE, a timeout or a disconnect does not
prove that a mutation did not run. No automatic replay or alternate
execution path is authorized while the authenticated gate is closed.

Startup diagnostics use fixed stages and codes rather than exception
text. The reviewed fixtures assert absence of synthetic credential and URL
strings in selected logs; they do not prove every possible logging sink
or application response is secret-free.

## Independently reconciled historical tests

Retrieved the complete [12 transport fixtures](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/extension-transport.test.js)
at both refs. Each literal test name matched exactly one successful
reporter line in both [baseline-source validation job 140531948357](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [final candidate validation job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The logs identify the #15 and #19 test merges into the same integration
commit, respectively, and report 73/73 and 108/108 passes, zero failures
or skips. No new test execution is claimed.

| Fixture | Reviewed assertions |
| --- | --- |
| Managed startup and hello | Two start calls create one mock socket; expected hello, connected state, selected log redaction |
| Invalid managed settings | Blocked, zero sockets and timers for missing, outside-scope and short credential fixtures |
| Structured replies and duplicates | One router call for repeated ID; structured success, duplicate rejection and arbitrary-code rejection |
| Reconnect and stale callbacks | Replacement connects; stale close/error callbacks cannot change connected state |
| Stale reply and ownership | Ownership false after close, no result delivered to replacement, same ID rejected, one dispatch |
| Stalled handshake and backoff | Connecting timeout, repeated delay bounds, stop clears timers; mock does not establish server hello acceptance |
| Unicode message sizes | Oversized response replaced by bounded error; oversized incoming bytes cause waiting without extra dispatch |
| Bookkeeping capacity | 256 unfinished mock dispatches, four QUEUE_FULL responses for 260 inputs |
| Transient startup exceptions | Managed-read and constructor exceptions, delayed recovery, correct fixed failure stages |
| Persistent startup exceptions | Both failure types: six attempts, five scheduled delays, blocked, no timers, fixed logs |
| Stop during startup delay | One managed read only, stopped, zero pending timers |
| Timer receiver | VM mock rejects wrong receiver; startup timer and hello transition succeed with native-receiver adapter |

The test harness uses fake sockets, managed storage, clock, timers and
router (and a VM timer-receiver mock in the last case). The synthetic
hello manifest version is 0.1.0, not an installed-release observation.
Age/capacity pruning of finished IDs, all malformed-message branches,
stalled storage reads, every transition/race and precise jitter distribution
are static source interpretations, not newly executed cases.
In particular the unfinished-capacity test does not assert eviction of
finished IDs or the actual router's independent 32-command limit.

## Disposition

PASS for the bounded repository-only transport contract and test-receipt
reconciliation: five matching blobs, 12/12 names in each run, 24/24 receipts.
No signed 0.1.4 runtime, actual server handshake, deployed reconnect,
external routing or application outcome was established here. Historical
disposable signed 0.1.3 CI remains separate evidence. All eight deployed
criteria in [#28](https://github.com/Neup123/kasm-chrome/pull/28) remain NOT RUN.
Signing and authenticated live gates remain closed. No new test execution,
runtime verification, signing, live access, deployment, manual workflow
dispatch or merge was performed. This supplement adds only a new Markdown
file and does not replace driver/README.md or any existing file.
