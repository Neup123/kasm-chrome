# Read, probe, type and click acceptance evidence

Repository-only supplement to [consolidated driver guide #27](https://github.com/Neup123/kasm-chrome/blob/dd2720d2ad705820d89748740014c1bbd83add82/driver/README.md).
The guide is not replaced or amended by this document. The authenticated live
and signing gates remain closed. Nothing below authorizes live inspection,
mutation, retries, signing or deployment.

## Verified source contract

Integration source fc1c636410f2bf1b7973ff7d612c77759ed3698b and final unsigned
candidate fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d were retrieved. Their first
160 content-script lines and first 160 fixture lines match exactly, as does
the shared protocol blob. These are bounded source comparisons, not evidence
that the complete browser runtime is identical.

[Content implementation](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/content.js#L9-L159);
[request limits and validation](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js#L100-L118).

| Operation | Source behavior | Evidence limit |
| --- | --- | --- |
| tabs.readText | Returns bounded text prefix, truncated, totalLength and url; innerText if available, otherwise textContent | Not complete history when truncated, conversation identity or application acceptance |
| tabs.eval page | URL, title bounded to 1024, readyState, bodyTextLength | Not bridge readiness or application state |
| tabs.eval elements | Exactly one selector match, descriptor, input/textarea value only if selected element does not match sensitiveField | Not target visibility, complete accessibility or secret-free text |
| tabs.eval storage | Fixed kasm_probe localStorage key at internal fixture origin only, value capped at 4096 | Not arbitrary storage, cookies or real account identity |
| tabs.type | Checks one interactable editable target; replaces by default, appends when clear=false; focuses, uses prototype setter or contenteditable insertText/fallback, emits input/change, reselects and checks exact value | Not submission, persistence, original node identity after rerender, or absence of listener side effects |
| tabs.click | Resolves one interactable selector, captures description, checks guard and calls element.click() once; returns clicked:true and matched | Not native pointer/keyboard events, navigation, sent-message receipt or server success |

Selectors are bounded to 2000, input and resulting field text to 64000,
and readText to 120000 JavaScript string units, not UTF-8 bytes.
The explicit read limit is 1–120000. Selector is required for click, type
and elements probe; readText may omit it to read body text.
Packaged probes reject arbitrary caller-supplied JavaScript. Returned page
text is not guaranteed free of sensitive information. The sensitive-field
predicate covers specified input types and autocomplete tokens, not all
application-specific credential fields. General selector click is not an
approval-specific authorization mechanism.

TYPE_NOT_APPLIED occurs after editing and events if the reselected value
differs. It does not roll back focus, field or listener effects. Shared guard
failures, re-resolution errors, timeout and disconnect do not prove absence
of mutation. The type implementation itself has no send click or Enter
dispatch; application listeners may have effects. clicked:true means the
packaged click returned, and matched is a pre-click description. Actual
send requires independent application-level evidence in a separately
authorized context. No retry or alternate execution path is authorized.

## Historical fixture evidence

Retrieved the [nine fixture definitions](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/extension-content.test.js#L21-L127)
and matched every literal test name exactly once in each existing log:
[baseline-source validation](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [final candidate validation](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The logs identify test merges of #15 and #19 into the same integration
commit, respectively, and report 73/73 and 108/108 passes, zero failures
or skips. No new test execution is claimed.

| Fixture | Reviewed assertions |
| --- | --- |
| Read | Seven-character prefix and truncated=true |
| Click | One click counter increment; ambiguous, missing and malformed selectors reject with no further increment. Test title mentions mouse/keyboard events, but explicit assertions count clicks, not all event types |
| Native setter | Instance setter not invoked; expected value and input/change events |
| Contenteditable | Mocked insertText and DOM fallback retain text, send counter zero |
| Rejected type | Input listener clears value; TYPE_NOT_APPLIED |
| Protected fields | Hidden, disabled, read-only, password and OTP targets reject; fixture values unchanged |
| Guard | Wrong sender, document token, expired command or changed URL reject before click counter increments |
| Packaged probes | Page/element metadata, remote code rejection, ChatGPT storage restriction |
| Fixture storage | Exactly kasm_probe result, not unrelated storage or cookies |

The signed 0.1.3 disposable Firefox logs also report type/click/readback,
independent cookie/localStorage markers and wrong-context rejection.
Append mode, focus/listener side effects, length boundaries and re-resolution
details are static source interpretations, not newly executed cases.

## Eight deployed acceptance criteria: evidence boundary

The original criteria are taken from the [immutable verification matrix](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/VERIFICATION.md).
The [signed gateway fixture log](https://github.com/Neup123/kasm-chrome/actions/runs/45971188640/job/140411752357)
and [signed restart/restore log](https://github.com/Neup123/kasm-chrome/actions/runs/46006819682/job/140531948215)
were retrieved again. Both report active signed 0.1.3, signedState 2,
and internal fixture success. The latter reports both disposable restarts,
same named identities, checksum-verified restore into a separate volume
and markers read without reseeding. The gateway log explicitly identifies
the fresh acceptance tab as fixture=true.

| # | Criterion | Existing repository/CI evidence | Missing deployed evidence and why |
| --- | --- | --- | --- |
| 1 | Policy installation | Disposable active signed 0.1.3 and ready bridge | Installed version, signature state and ready bridge of actual deployed process; disposable CI is a different instance |
| 2 | Two named containers visible in desktop UI | Distinct named identities and persistence | Desktop visibility, color/icon and actual named contexts; API identity is not a GUI observation |
| 3 | ChatGPT tab in named context | Fresh named fixture tab | Actual ChatGPT tab and container marker; fixture URL is not a real authenticated tab |
| 4 | Read/type/send | Fixture readback, wrong-context rejection and synthetic DOM tests | Authorized real composer, intended conversation and observed sent-message result; dispatch and fixture retention do not establish remote app outcome |
| 5 | Reconnect after restart | Disposable driver and Firefox restart, ready bridge and fixture readback | Deployed restart and authorized subsequent command; CI instance does not identify deployed resources |
| 6 | Independent sessions | Independent synthetic markers retained after restart/restore | Two actual deployed test contexts and independent readback; fixture markers do not establish real account separation |
| 7 | Proxy authentication | Internal gateway unauthenticated rejection and authenticated ready bridge | External TLS/port 1004 and actual authorized browser/driver routing; internal gateway does not certify external listener. Historical production Authelia requirement is outside isolated scope |
| 8 | Rollback and volume preservation | Stopped synthetic profile archive/checksum, separate restored volume, same-image recreation and persistent markers | Deployed mount identity, private backup/restore, prior image/configuration rollback and post-rollback health; same-image recovery is not image-version rollback |

All eight deployed criteria are NOT RUN, not FAIL. The final candidate #19
is unsigned; its source and synthetic evidence cannot inherit signed runtime
acceptance from 0.1.3. No new runtime test, signing, live request, deployment,
manual workflow dispatch or merge was performed. Missing receipts are
requirements, not permission to collect them under the closed gates.

This standalone documentation supplement targets the integration branch
directly. PR #27 remains a separate review candidate; no existing README
is changed. The evidence gap closed is the repository-only read/probe/type/
click outcome contract and its explicit deployed-criteria boundary, not
deployed acceptance itself.
