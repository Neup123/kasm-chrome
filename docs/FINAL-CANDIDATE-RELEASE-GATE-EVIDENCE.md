# Final 0.1.4 candidate: offline release-verifier acceptance evidence

Date: 2026-11-28 UTC. Scope: repository artifacts and the existing Python
archive verifier only; no signing, Firefox installation, runtime testing,
live access, deployment or merge.

## Gap and inputs

The [earlier release evidence](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/RELEASE-ACCEPTANCE-EVIDENCE.md#independently-executed-stale-package-gate-2026-11-27)
records stale signed-package rejection against the initial #16 candidate.
[Draft #19](https://github.com/Neup123/kasm-chrome/pull/19) has since introduced
a distinct combined extension tree. [Draft #21](https://github.com/Neup123/kasm-chrome/pull/21)
records final unsigned archive provenance, but not execution of the
release verifier against that exact final candidate and the retained signed
0.1.3 artifact. This record closes that narrow offline gap.

- Signed integration source: `fc1c636410f2bf1b7973ff7d612c77759ed3698b`.
- Final #19 source: `fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d`.
- [Existing verifier](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/scripts/verify-xpi.py):
  fetched from integration, also checked at #19; exact local Git blob
  `0df07b7cfb9f345e25401db66503e8d42d1f0668`.
  No verifier modifications or substitute implementation.
- Actual [signed artifact 15181569855](https://github.com/Neup123/kasm-chrome/actions/runs/45965157214/artifacts/15181569855)
  downloaded through the GitHub connector in this turn. Retained
  [unsigned artifact 15240603382](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/artifacts/15240603382)
  from the previous turn was re-read and independently hashed in this turn.

## Exact input verification

Both outer ZIP and inner XPI CRC checks returned no failing entry. Payload
inventories were checked against the exact seven expected names. Source files
were reconstructed in temporary local directories from the archives; for the
signed baseline manifest, restored the reviewed formatting from the candidate
manifest with version 0.1.3, checked its JSON semantics against the signed
manifest, and checked its exact Git blob against integration.
Calculated Git blob SHA-1 over all seven reconstructed source files in each
directory and compared each with the immutable GitHub contents API receipts:
7/7 match in each directory. The five unchanged files (LICENSE, background.js,
core.js, protocol.js and transport.js) match in both; only these two differ:

| Source file | Signed integration blob | Final candidate blob |
| --- | --- | --- |
| content.js | `e8736778694f40cfc0909aa9bee22b6b4457b8a3` | `50638e3cf506947d5aad4a8539d3d2f85fdeadae` |
| manifest.json | `252628291dc233a501e6f2827694b42d26c8eaca` | `bac18e5a82a93f3319149947ba00f8d57c015320` |

| Archive | Measured SHA-256 |
| --- | --- |
| Signed outer ZIP | `005ffe16836259ba907966d0f2b77139aa05458a7e30ba2a2fe61b8700323f11` |
| Signed inner XPI | `06daaffce4d70e47568a33bee00c15ab4df5231f754fee0ec9eefbee0deb3d46` |
| Unsigned outer ZIP | `6c0aafc85d3d27b527b6897f14f5bb20cf9ba4e46ea840172d51afcae76988ec` |
| Unsigned inner XPI | `c0c8c34f8e5de008815f512ec40abc65763fa721a3efed3d2fe9ad6f7c699eb5` |

All four match the existing archive receipts. The actual signed XPI Git blob
`3de4aef1611c8e7e6de2054d75929f99e2b0fe7b` and signed metadata blob
`f01597d36de048cf9661deebccdb5a7e897bf00c` were also independently calculated
and matched the recorded retained identities. The metadata blob at final
#19 was fetched and confirmed unchanged.

## Executed verifier matrix

Ran the exact existing verifier as a local Python subprocess, with
`--source` pointing to the appropriate reconstructed directory. All signed
XPI checks used `--require-signature --metadata signed-artifact.json`.
The two controlled directories contain the exact integration files except
for the single indicated candidate file. The unsigned candidate positive
check omitted both release-only flags; its negative check enabled
`--require-signature` (there is no matching signed metadata).

| Input XPI / source / mode | Actual exit | Actual result |
| --- | ---: | --- |
| Signed 0.1.3 / integration / signed required + metadata | 0 | Version 0.1.3; source_files_match=true; signature_entries_present=true; cryptographic_trust_verified=false |
| Signed 0.1.3 / final #19 / signed required + metadata | 1 | XPI payload differs from the reviewed source. |
| Signed 0.1.3 / integration plus candidate manifest only / signed required + metadata | 1 | Signed manifest semantics differ from the reviewed source. |
| Signed 0.1.3 / integration plus candidate content.js only / signed required + metadata | 1 | XPI payload differs from the reviewed source. |
| Unsigned final 0.1.4 / final #19 / ordinary verification | 0 | Version 0.1.4; source_files_match=true; signature_entries_present=false; cryptographic_trust_verified=false |
| Unsigned final 0.1.4 / final #19 / signed required | 1 | AMO signature entries are missing; unsigned image builds are blocked. |

All six expected exit codes were asserted by the local harness. The actual
full candidate rejection first encountered the executable payload mismatch;
the independent manifest-only case establishes the separate version/manifest
guard. This is stronger than treating the old package as stale merely because
its version label differs. The final unsigned package passes ordinary source
verification but fails the signature-required invocation even when source
matches. No archive or source file was altered on GitHub.

## Disposition and exclusions

**PASS — repository-only subcriterion:** the existing verifier accepts the
correct signed baseline in its archive/metadata scope, rejects that same
signed XPI against final #19 on actual source identity, independently rejects
both changed components, accepts the matching final unsigned package for
ordinary verification, and rejects it in signature-required mode.

The verifier deliberately returns cryptographic_trust_verified=false on
both successful checks. This is not a Firefox signature-trust test, Docker
image build, deployment or positive 0.1.4 signing result. The exact candidate
still needs its own authorized signed artifact, signed Firefox runtime
acceptance, actual ChatGPT markup and control receipts, deployed routing,
restart/persistence and image-version rollback. All eight deployed criteria
remain NOT RUN. The signing and authenticated live gates remain closed.
No new CI execution was requested. No runtime, signing, live connection,
deployment or merge was performed. No new state machine, verifier logic,
test file or workflow is introduced; only this evidence document is added.
