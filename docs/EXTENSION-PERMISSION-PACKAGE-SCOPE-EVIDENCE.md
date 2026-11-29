# Extension permission, packaged-code and review-scope evidence

Repository-only supplement following [protocol/OpenAPI reconciliation #32](https://github.com/Neup123/kasm-chrome/pull/32).
Earlier [package provenance #21](https://github.com/Neup123/kasm-chrome/pull/21),
[release gate #22](https://github.com/Neup123/kasm-chrome/pull/22) and
[build wiring #23](https://github.com/Neup123/kasm-chrome/pull/23) cover archive identity
and verifier enforcement. This record addresses the distinct manifest
permission delta, bounded executable-source inspection, reviewer-note
consistency and historical artifact/lint test receipts. It neither requests
signing nor authorizes use of the closed authenticated channel.

## Exact manifest comparison

Retrieved and parsed the two immutable source manifests:
[signed integration 0.1.3](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/manifest.json)
(Git blob 252628291dc233a501e6f2827694b42d26c8eaca) and
[unsigned candidate 0.1.4](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/extension/manifest.json)
(Git blob bac18e5a82a93f3319149947ba00f8d57c015320).
Compared every top-level JSON value using serialized equality. The sole
difference is version, from 0.1.3 to 0.1.4; no key added or removed.
In particular, all of the following declarations are unchanged:

| Manifest property | Both source revisions |
| --- | --- |
| Manifest version | 2 |
| Extension identity | kasm-agent@chabad.gr |
| API permissions | contextualIdentities, cookies, storage |
| Host permissions | https://chatgpt.com/* and http://driver/* |
| Background | Persistent; protocol.js, core.js, transport.js, background.js in that order |
| Content security policy | default-src none; script-src self; object-src none; connect-src ws://driver:8080; base-uri none |
| Gecko minimum version | 140.0; Android minimum 142.0 |
| Required data-collection categories | websiteContent, websiteActivity, browsingActivity, personalCommunications |

No new manifest permission, host pattern, background script, data
collection category or CSP relaxation is introduced in final #19. This
is a source declaration comparison, not a browser-enforced permission
test or proof that the modified executable has identical behavior.
The minimum-version declarations are not compatibility tests of every
version or Android. The candidate remains unsigned. The actual archive
provenance receipts are separately recorded in #21 and #22; no archive
bytes were newly downloaded in this reconciliation.

## Bounded source review

Retrieved the five executable extension JavaScript files at both
source refs (ten file inspections). Applied the same literal regex
scans to every complete file: direct eval/Function call spellings,
importScripts/dynamic import/userScripts spellings, browser.cookies
access, fetch/XMLHttpRequest spellings and WebSocket constructor
spellings. The following counts are per five-file source revision:

| Pattern group | Integration | Candidate |
| --- | ---: | ---: |
| Direct eval or Function calls | 0 | 0 |
| importScripts, dynamic import or userScripts | 0 | 0 |
| browser.cookies access | 0 | 0 |
| fetch calls or XMLHttpRequest | 0 | 0 |
| new WebSocket or WebSocketImpl | 1 | 1 |

The sole constructor match in each revision is in
[transport.js](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/transport.js),
whose full blob is unchanged (041c5698c039e30d062206308aa7d588c4ee76d5).
This is a lexical scan of selected spellings, not AST-level data-flow
analysis, exhaustive detection of indirect calls, or proof of network
isolation. It does not cover scripts on the visited page or code outside
these five extension files.

The [router](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/core.js)
(blob 3a03491644edfb512ff1b3abc4cac6d3a5cdcd4a) uses named contextual
identities and tab APIs; it injects the packaged protocol.js/content.js
files and sends the operation to frame 0. The unchanged
[protocol](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js)
(blob d149897d904ce57eb9f7cedc1b6ebe429de319d1) checks the allowed URL
origins and credentials; the internal HTTP origin is port 8080, narrower
than the declared driver host permission. The transport requires the
fixed managed WebSocket endpoint. The background entrypoint
(blob b9031b035e77e1f933d529967b386226b3622ee6) wires that router and
transport. These are source checks, not observed network or browser
enforcement. Their detailed mock/local test boundaries are in #29–#32.

The unchanged [AMO reviewer notes](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/docs/amo-reviewer-notes.md)
(blob ee6c119de32e76ae786f687bac12672e534a1d58) describe the permission
rationale: contextual identity and cookie-store selection, managed
storage configuration and the two host scopes. The cookies permission
does not by itself prove cookie enumeration; the reviewed code has no
literal browser.cookies access. The notes explicitly describe page
text, URLs, input results and conversation content as potentially
transmitted to the private driver. The manifest declares those data
categories; the declarations are not proof of consent or privacy
compliance. The internal WebSocket is plain WS, not TLS. The notes'
same-host network and external HTTPS descriptions require actual
topology/routing evidence; no deployed network was observed here.
No assertion of complete absence of leakage or acceptance by Mozilla
of the final candidate is warranted by this scan.

The reviewer notes' final signing caveat is historical and should be
read with the signed 0.1.3 disposable acceptance record and separate
unsigned 0.1.4 evidence. It is not a claim that 0.1.3 never received a
signed artifact. Neither those notes nor the unchanged manifest grant
authorization for a new signing operation.

## Historical artifact regression and lint receipts

Retrieved the complete [artifact test file](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/artifact.test.js)
at both refs; identical blob e4d5f8b3121df601f3f0b7f6f0030c0ba2615c4a.
The signing script (e76ca2af1c5a4b1c1a42e4dab340f1497f7735cf),
verifier (0df07b7cfb9f345e25401db66503e8d42d1f0668), policy file
(9a0fcde46d15bb64cd77557814231205224866cb) and root package manifest
(013cf39061336c3cebc8df39540f338699848152) also match across refs.

Each of the two literal test names was matched exactly once to a
passing reporter line in each existing validation job:
[baseline-source job 140531948357](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [candidate job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The logs identify GitHub test merges 8822716 (#15) and e67a102 (#19)
into the exact integration commit and report 73/73 and 108/108 passes,
zero failed/skipped. Both logs independently report zero extension
lint errors and zero warnings for npm run lint:extension (the package
script invokes web-ext lint with warnings-as-errors).

| Existing test | Reviewed assertions |
| --- | --- |
| artifact verifier checks source identity, unsigned rejection, tampering and metadata | Temporary synthetic archive accepted as unsigned; signature-required mode rejects unsigned; fake signature structure explicitly does not establish cryptographic trust; matching synthetic metadata accepted, changed payload and mismatched hash rejected |
| signing refuses to run without secure credentials and never requests plaintext input | Subprocess environment removes both AMO credential variables; expected exit 1 and fixed blocked/no-plaintext-input messages |

The fake signature entries are explicitly labeled test structure, not
genuine signing evidence. The credential-absence test asserts the
exit and messages; it is not an exhaustive audit of every signing
path or independent network observation. The source guard occurs
before invoking the signing subprocess. No actual signing command,
credential access or new test execution was performed in this turn.
The actual retained signed artifact and offline verifier evidence
remain in #21–#23. Lint success is not a Mozilla review or a browser
signature acceptance test.

## Deployed acceptance boundary

The eight original criteria from [immutable verification matrix #12](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/VERIFICATION.md)
and [supplement #28](https://github.com/Neup123/kasm-chrome/pull/28) remain unchanged.
The manifest and historical test evidence cannot establish observations
of the actual deployed process, browser or application.

| # | Criterion | Status | Missing deployed proof |
| --- | --- | --- | --- |
| 1 | Policy installation | NOT RUN | Actual installed version, signature state and ready bridge |
| 2 | Two named containers visible in desktop UI | NOT RUN | Actual desktop identities, colors and icons |
| 3 | ChatGPT tab in named context | NOT RUN | Real ChatGPT tab and container marker |
| 4 | Read/type/send | NOT RUN | Authorized real composer and observable sent-message result |
| 5 | Reconnect after restart | NOT RUN | Deployed restart and subsequent authorized command |
| 6 | Independent sessions | NOT RUN | Actual deployed test contexts and independent readback |
| 7 | Proxy authentication | NOT RUN | External TLS and actual authorized browser/driver routing |
| 8 | Rollback and volume preservation | NOT RUN | Deployed mount identity, private backup restore, prior image/configuration rollback and health |

Disposition: PASS for the bounded manifest-delta, source-scan and
historical artifact/lint reconciliation. The version is the only
manifest change; two regression names match both CI runs (four
receipts); both lint runs report zero errors/warnings. Full security,
privacy, browser-enforced permission behavior, cryptographic trust
of a matching signed 0.1.4 package and all deployed criteria remain
unproven. All eight deployed criteria are NOT RUN, not FAIL.
Signing and authenticated live gates remain closed. No new test,
runtime verification, signing, live access, deployment, workflow
dispatch or merge was performed. Only this new Markdown file is added.
