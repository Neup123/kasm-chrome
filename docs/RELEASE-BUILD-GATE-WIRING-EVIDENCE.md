# Release build-gate wiring and metadata enforcement evidence

Date: 2026-11-29 UTC. Repository-only acceptance subcriterion. No Docker build,
Firefox installation, signing, live request, deployed test, workflow dispatch,
deployment or merge.

## Gap

[Draft #22](https://github.com/Neup123/kasm-chrome/pull/22) records offline
source and signature-structure verifier results. It does not trace the actual
Compose-to-Dockerfile-to-policy build path at both source identities or isolate
each signed-metadata field using the genuine signed package. This record
closes those specific source/metadata evidence gaps. It does not close deployed
acceptance criterion 1 (policy installation).

## Immutable source trace

Fetched the following files from both integration `fc1c636410f2bf1b7973ff7d612c77759ed3698b` and
the final candidate #19 `fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d`.
All seven relevant build/policy/input blob comparisons matched:

| Path | Identical Git blob on both refs |
| --- | --- |
| [docker-compose.yml](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/docker-compose.yml) | `36142f136c0666af89fde518f00964d82cf6737e` |
| [docker-compose.release-acceptance.yml](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/docker-compose.release-acceptance.yml) | `ce6921f831ee74c5cc20b92e1c504e2341f6ee28` |
| [firefox/Dockerfile](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/firefox/Dockerfile) | `f839e4031c78ca1addeeddf1f7435a08c0babc61` |
| [firefox/policies.json](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/firefox/policies.json) | `9a0fcde46d15bb64cd77557814231205224866cb` |
| [.dockerignore](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/.dockerignore) | `47208e404be096b7bb3732af88ed3164dcaed177` |
| [scripts/verify-xpi.py](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/scripts/verify-xpi.py) | `0df07b7cfb9f345e25401db66503e8d42d1f0668` |
| [artifacts/signed-artifact.json](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/artifacts/signed-artifact.json) | `f01597d36de048cf9661deebccdb5a7e897bf00c` |

Additionally retrieved the binary artifact blob identity from both refs:
`artifacts/kasm-agent-signed.xpi` = `3de4aef1611c8e7e6de2054d75929f99e2b0fe7b`.

Both Compose recipes declare context `.` and `firefox/Dockerfile` for the
Firefox image. The root .dockerignore excludes artifacts/* except the exact
signed XPI and signed metadata paths; the ordinary unsigned artifact is not a
build input. The Dockerfile copies these two files, the extension source
directory and existing verifier into the signed-extension stage, and invokes
the verifier with both --require-signature and --metadata before the final
image copies companion.xpi from that stage. The final image copies
firefox/policies.json into /etc/firefox/policies/policies.json and the verified
XPI into /opt/kasm-driver/companion.xpi. Policy specifies force_installed for
kasm-agent@chabad.gr at the matching file URL, with contextual identity and
context UI preferences locked true.

This establishes the declared build dependency and exact path consistency,
not an observed build result or Firefox policy execution. No alternative
recipe, cache behavior, mutable base image, Compose rendering or runtime
configuration is independently certified by this source trace.

## Actual offline inputs and executions

Re-read the retained downloaded GitHub archives
[15181569855](https://github.com/Neup123/kasm-chrome/actions/runs/45965157214/artifacts/15181569855)
and [15240603382](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/artifacts/15240603382).
Measured outer/inner SHA-256 values matched the existing receipts; CRC checks
on all four ZIPs passed. Signed XPI and metadata Git blobs calculated from the
actual archive bytes matched both repository refs. The unsigned inventory
contained exactly seven expected files and the signed inventory those seven
plus five classic/COSE signature entries.

Reconstructed two temporary seven-file source directories; used the signed
payload for baseline non-manifest files, and restored the baseline manifest
from the candidate manifest by changing only version 0.1.4 to 0.1.3, checking
JSON semantics against the actual signed manifest. All 14 source blob hashes
matched the immutable GitHub source receipts (including baseline content.js
e8736778694f40cfc0909aa9bee22b6b4457b8a3 and candidate content.js
50638e3cf506947d5aad4a8539d3d2f85fdeadae). Copied the existing verifier from
its retrieved source and verified its exact local Git blob before execution.

Executed Python verifier subprocesses with the Dockerfile-equivalent flags
--require-signature and --metadata and the corresponding local source path.
The metadata-only negative cases use the genuine signed XPI and exact baseline
source; each changes only the named field in a temporary JSON copy.

| Inputs | Observed exit | Observed result |
| --- | ---: | --- |
| Signed baseline XPI, baseline source, exact metadata | 0 | source_files_match=true; signature_entries_present=true; cryptographic_trust_verified=false |
| Retained signed XPI, final #19 source, exact metadata | 1 | XPI payload differs from the reviewed source. |
| Final unsigned XPI substituted, final #19 source, retained metadata | 1 | AMO signature entries are missing; unsigned image builds are blocked. |
| Signed baseline, metadata SHA-256 only changed to 64 zeros | 1 | Signed artifact metadata does not match the XPI. |
| Signed baseline, metadata version only changed to 0.1.4 | 1 | Signed artifact metadata does not match the XPI. |
| Signed baseline, metadata extension_id only changed to a synthetic different ID | 1 | Signed artifact metadata does not match the XPI. |
| Signed baseline, metadata channel only changed to listed | 1 | Signed artifact must record the unlisted channel. |

All seven expected exit codes were asserted in this turn. These are local
verifier subprocess results, not Docker builds or deployed tests. No source,
artifact or metadata was changed on GitHub. Direct git ls-remote failed DNS;
the GitHub connector supplied immutable file receipts, and actual archive
bytes were available in the local working environment.

## Disposition

PASS for the bounded source-level build wiring and offline metadata
enforcement checks. The retained signed package is not compatible with #19.
Changing metadata cannot make the mismatched executable payload acceptable.
The unsigned substitute is rejected before metadata validation. Successful
offline verification explicitly does not establish cryptographic trust.
Existing source controls, metadata checks, and policy are reused rather than
duplicated or modified.

No matching signed 0.1.4 package, actual Docker build or installed runtime,
real ChatGPT interaction, deployed routing, restart/persistence, or rollback
is proven by this work. All eight deployed criteria remain NOT RUN. The
signing and authenticated live gates remain closed. No further runtime or
signing action is authorized by this record. No new state machine, production
logic, test harness in the repository or workflow is introduced.
