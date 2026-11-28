# Final 108-test candidate package provenance — 2026-11-28 UTC

Scope: repository and existing GitHub Actions artifact evidence only. No signing,
new CI execution, runtime verification, live driver connection, deployment or
merge. This closes the exact final-build archive-byte subcriterion, not any of
the eight deployed acceptance criteria in [draft #12](https://github.com/Neup123/kasm-chrome/pull/12).

## Why this is a distinct receipt

The [earlier generic candidate receipt](https://github.com/Neup123/kasm-chrome/blob/fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d/docs/GENERIC-EFFORT-EVIDENCE.md)
independently verified artifact 15233278554 from the 100-test build. The later
108-test evidence explicitly limits that receipt to the unchanged extension
source, not the later ZIP's bytes. This check independently downloads and
verifies the package from the final 108-test PR-head build, without rebuilding.

- [Draft #19](https://github.com/Neup123/kasm-chrome/pull/19) head retrieved:
  `fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d`; base
  `fc1c636410f2bf1b7973ff7d612c77759ed3698b` (isolated integration).
- [Final validation job 140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419):
  retrieved log explicitly checks out PR merge ref `e67a102`, merging that
  head into that base. This is GitHub's test merge ref, not a repository merge.
  Log reports 108 tests, 108 pass, 0 fail, 0 skipped, 0 extension lint errors
  or warnings, source_files_match=true, signature_entries_present=false.
- [Artifact 15240603382](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/artifacts/15240603382):
  artifact metadata identifies run 46090173037 and the exact PR head above;
  artifact was not expired at retrieval. Downloaded through GitHub connector.

## Independently measured archive bytes

Python standard-library zipfile, hashlib and json were used on the downloaded
bytes. Both CRC checks returned no failing entries; exact name lists were
checked for completeness and duplicates. SHA-256 was calculated over each
whole archive, and each payload Git blob SHA-1 over the Git blob header plus
the exact payload bytes. Each SHA-1 was independently compared against
the GitHub contents API for the corresponding immutable PR-head source file.

| Check | Measured result |
| --- | --- |
| Outer ZIP size | 22,682 bytes; matches artifact metadata |
| Outer ZIP SHA-256 | `6c0aafc85d3d27b527b6897f14f5bb20cf9ba4e46ea840172d51afcae76988ec`; matches artifact metadata |
| Outer inventory | Exactly one kasm-agent-unsigned.xpi; CRC PASS |
| Inner XPI size | 22,802 bytes |
| Inner XPI SHA-256 | `c0c8c34f8e5de008815f512ec40abc65763fa721a3efed3d2fe9ad6f7c699eb5`; matches final job log |
| Inner inventory | Exactly seven expected files; no duplicate/additional entries; CRC PASS |
| Manifest identity | 0.1.4; kasm-agent@chabad.gr |
| Signature | No signature entries; unsigned |

| Extension path | Calculated Git blob SHA-1, also returned by GitHub at exact head |
| --- | --- |
| LICENSE | `fb698beea6cd2d6dc5001c794325cde723428230` |
| background.js | `b9031b035e77e1f933d529967b386226b3622ee6` |
| content.js | `50638e3cf506947d5aad4a8539d3d2f85fdeadae` |
| core.js | `3a03491644edfb512ff1b3abc4cac6d3a5cdcd4a` |
| manifest.json | `bac18e5a82a93f3319149947ba00f8d57c015320` |
| protocol.js | `d149897d904ce57eb9f7cedc1b6ebe429de319d1` |
| transport.js | `041c5698c039e30d062206308aa7d588c4ee76d5` |

All seven comparisons match. The artifact and test log are now directly bound
to the final PR-head source payload, including the later test-only follow-up;
the XPI itself does not contain the test suite. Archive hash identifies this
particular build, not a deterministic ZIP hash across rebuilds. Earlier archive
receipts remain historical and are not overwritten.

## Disposition

**PASS (repository-only subcriterion):** independent byte-level provenance
of the exact published unsigned package from the final 108-test validation
job, in addition to the earlier 100-test build receipt. No new test execution
is claimed. This does not change the candidate's unsigned status or establish
signature trust. No matching signed 0.1.4 artifact, signed installation,
actual ChatGPT UI metadata, real effort selection/readback, approval or other
controls, deployed health, external routing, deployed restart/persistence
or image-version rollback has been verified here. All eight deployed
criteria remain NOT RUN. The signing and authenticated live gates remain
closed; no retry or alternate execution path is authorized.

This standalone documentation draft targets the isolated integration branch,
without importing code or tests from #19 or changing the broader draft #12.
