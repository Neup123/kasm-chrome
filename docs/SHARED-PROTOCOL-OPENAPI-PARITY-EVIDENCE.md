# Shared protocol and OpenAPI parity evidence

Repository-only supplement to [server delivery evidence #31](https://github.com/Neup123/kasm-chrome/pull/31).
The [earlier traceability record](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/RELEASE-TEST-TRACEABILITY.md)
counts the protocol fixtures but does not reconcile the published HTTP
request schema with the shared runtime validator. This document closes
that evidence gap by identifying both agreement and actual limitations.
It does not change the schema, command allowlist, validator or any existing
file. It is not authorization for a deployed request.

## Source and method

Retrieved the three files at integration fc1c636410f2bf1b7973ff7d612c77759ed3698b and final unsigned
candidate fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d. Each complete Git blob matches across both refs.

| File | Git blob |
| --- | --- |
| [extension/protocol.js](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/extension/protocol.js) | d149897d904ce57eb9f7cedc1b6ebe429de319d1 |
| [tests/protocol.test.js](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/tests/protocol.test.js) | 4e9e7430091e4ac6fc50bcb00c3507a4eb976503 |
| [docs/openapi.json](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/docs/openapi.json) | 907d5999b640bef75afa94c68c90c5bad92fdbc2 |

Parsed the actual OpenAPI JSON and extracted the literal FIELDS mapping
from the actual protocol source. Compared each oneOf command's property
names against FIELDS plus the HTTP common fields (cmd, optional id,
optional timeoutMs, and container except containers.list). Compared
unconditional required sets against the reviewed runtime checks, with
id/deadline normalization accounted for at the HTTP layer. Inspected
the elements-probe conditional requirement separately. Evaluated selected
literal schema property patterns and minLength predicates against
synthetic values. This is a structural and static source audit, not a
full JSON Schema validator execution or a newly executed runtime test.

## Structural agreement

| Command | HTTP property inventory | Unconditional required fields |
| --- | --- | --- |
| containers.ensure | Match | cmd, container |
| containers.list | Match | cmd |
| tabs.create | Match | cmd, container, url |
| tabs.navigate | Match | cmd, container, tabId, url |
| tabs.close | Match | cmd, container, tabId |
| tabs.list | Match | cmd, container |
| tabs.readText | Match | cmd, container, tabId |
| tabs.eval | Match | cmd, container, tabId, probe |
| tabs.click | Match | cmd, container, tabId, selector |
| tabs.type | Match | cmd, container, tabId, text, selector |
| tabs.setEffort | Match | cmd, container, tabId, effort |
| tabs.approve | Match | cmd, container, tabId |
| tabs.key | Match | cmd, container, tabId, key |
| tabs.inspectAt | Match | cmd, container, tabId, x, y |
| tabs.clickAt | Match | cmd, container, tabId, x, y, inspectionId |
| tabs.mapInteractive | Match | cmd, container, tabId |

All 16 branches have additionalProperties=false. There are 16 distinct
command keys in the shared field mapping and no missing command branch.
All 16 required-field sets match the reviewed HTTP contract; the
tabs.eval conditional schema requires selector when probe=elements,
as does the runtime. All 16 timeout bounds match (100–60000 ms).
Reviewed matching effort enum (Low, Medium, High), probe enum,
coordinate numeric bounds, inspection ID pattern, color/icon enums,
boolean fields and text/selector/read length maxima. A valid inspection
ID string does not establish a fresh saved inspection; a valid selector
string does not establish a unique actionable element.

The schema describes HTTP input. It deliberately omits deadline and
makes id optional: [server dispatch](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/driver/server.js)
generates an ID if nullish, overwrites any caller deadline and removes
timeoutMs before shared validation and dispatch. The wire protocol
requires the resulting ID and the router requires a finite live
deadline. The schema's info.version is 0.1.0; the protocol version
constant is 1; neither is an observation of the installed extension.
The same schema and protocol blobs apply to 0.1.3 and unsigned 0.1.4.

## Verified differences and semantic boundaries

Structural agreement is not equivalence of accepted input sets. The
following differences remain open for schema/validator alignment review.
The first five examples passed the indicated schema-property checks
when evaluated directly against the retrieved JSON; rejection by the
runtime follows from the actual source checks (not a fresh execution).

| Difference | Schema property or HTTP description | Runtime source behavior |
| --- | --- | --- |
| Unmodified letter | key=M matches pattern | Rejects letter/digit without modifier |
| Repeated modifier | key=Ctrl+Ctrl+M matches pattern | Rejects duplicate modifier |
| Service whitespace | service=GitHub followed by a space matches pattern | Rejects leading/trailing whitespace via trim equality |
| Container whitespace | Leading-space container satisfies minLength/maxLength | Rejects non-trimmed names and control characters |
| Selector whitespace | One space satisfies minLength/maxLength | Rejects blank selector via trim check |
| URL scope | URI format plus prose about allowed origins; no origin assertion in schema | Parsed URL origin and credentials checked by isAllowedUrl |
| tabId numeric range | Integer, minimum 0; no safe-integer maximum | Requires nonnegative JavaScript safe integer |
| String length units | JSON Schema maxLength counts Unicode characters | JavaScript string.length counts UTF-16 code units; byte limit is separate |
| Nullish HTTP defaults | id and timeoutMs may be omitted but their schemas do not permit null | Server nullish coalescing generates ID/defaults timeout before validation |
| Supplied HTTP deadline | Absent from schema; additionalProperties=false | Server overwrites caller deadline before validation; this cannot extend the authoritative timeout |

A client-side schema acceptance must not be interpreted as runtime
acceptance, authorization or application success. Conversely, a field
accepted by server normalization is not necessarily documented as
supported public input. These differences are recorded without
widening the validator or proposing a path around it.

The OpenAPI paths describe status GET, commands POST and openapi.json
GET, under the driver API prefix and the API-key security scheme.
Source review confirms the separate private WebSocket/fixture routes
are not in this published paths inventory. The status/openapi GET
response listings omit some handler-level error statuses (for example
403 for Origin or 400 for query rejection); openapi GET lists only 200.
Command response schemas are generic success/error envelopes, not
command-specific result schemas. A 200 envelope is not a typed proof of
real application outcome. No OpenAPI client generation, external
endpoint call or complete response-contract validation was performed.

## Independently reconciled historical protocol tests

Retrieved the entire six-test protocol file at both refs. Every literal
test name matched exactly one passing reporter line in each existing
[baseline-source job 140531948357](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [final candidate job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
The logs identify GitHub test merges 8822716 (#15) and e67a102 (#19)
into the exact integration commit. They report 73/73 and 108/108 passes,
zero failed/skipped. These are historical CI receipts, not newly run tests.

| Fixture | Reviewed assertions |
| --- | --- |
| Origin allowlist | Two allowed examples; lookalikes, alternate ports, credentials and other schemes rejected |
| Bounded tab request | Valid type request preserved; missing/blank/untrimmed container, negative tab, blank selector, excessive/wrong text, nonboolean clear and extra field reject |
| Packaged probe | Page probe accepted; four arbitrary-code field names and unknown probe rejected |
| Wire values | Selected malformed IDs, nonfinite deadline, timeout outside range and container on containers.list reject |
| Conversation controls | Three effort values accepted; unsupported/missing effort rejects; optional service and bounded service examples; selected keys accepted and unsupported/bare/repeated keys reject |
| Viewport controls | Fractional coordinate accepted, invalid coordinates rejected, valid inspection ID shape retained, missing/malformed/uppercase IDs rejected, extra code field rejected |

The test name referring to every tab command uses a type-request fixture;
it does not independently execute every command/field combination.
The viewport fixture checks ID shape, not token consumption.
There is no full schema-versus-validator differential test in these
six fixtures. The static property audit is new evidence in this document,
not proof of exhaustive schema equivalence. Actual external API routing,
every boundary case, schema-validator behavior in generated clients and
live UI acceptance remain unproven.

## Deployed acceptance boundary

The eight original criteria from [immutable verification matrix #12](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/VERIFICATION.md)
and [supplement #28](https://github.com/Neup123/kasm-chrome/pull/28) remain unchanged.
Repository shape and historical protocol tests cannot substitute for
observations of the deployed process, browser or application.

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

Disposition: PASS for the bounded evidence reconciliation (3 matching
blobs, 16/16 structural field/required sets, 6/6 test names in both
historical jobs, 12/12 receipts). Full schema/runtime parity is NOT
ESTABLISHED; the known differences above are recorded, not fixed.
All eight deployed criteria are NOT RUN, not FAIL. Signing and the
authenticated live gate remain closed. No new runtime or test execution,
signing, live access, deployment, manual workflow dispatch or merge was
performed. Only this new Markdown evidence document is added.
