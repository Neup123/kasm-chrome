# Combined 0.1.4 candidate — independent archive-byte evidence

This is an offline acceptance supplement to [combined candidate #37](https://github.com/Neup123/kasm-chrome/pull/37) and [previous artifact evidence #21](https://github.com/Neup123/kasm-chrome/pull/21). It closes the independent archive-download and byte-verification gap left by the successful combined CI receipt. It neither stages a signed package nor changes the candidate or integration branch.

## Provenance and actual downloads

Retrieved both artifact inventories through GitHub Actions and downloaded both archives through the artifact connector. The inventory binds each artifact to the indicated head and workflow. Independently computed SHA-256 over the downloaded outer archives and their single inner XPI, verified ZIP CRCs and checked entry uniqueness. Both outer inventories contain exactly kasm-agent-unsigned.xpi.

| Property | Final effort draft #19 | Combined draft #37 |
| --- | --- | --- |
| Head | fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d | 537ac04bc69b0a53fd489d57a22aa2dbd0124d9d |
| Workflow run | 46090173037 | 46330717450 |
| Artifact ID | 15240603382 | 15337672572 |
| Outer ZIP bytes | 22682 | 22684 |
| Outer SHA-256 | 6c0aafc85d3d27b527b6897f14f5bb20cf9ba4e46ea840172d51afcae76988ec | a3a5af210619bf317ed6256ad5154d4e79f65bfb06edd722f96fd175ec74154d |
| Inner XPI bytes | 22802 | 22802 |
| Inner SHA-256 | c0c8c34f8e5de008815f512ec40abc65763fa721a3efed3d2fe9ad6f7c699eb5 | 447f7ec090996ff4bbc0e5c201bf01b3db1425959403e387470fbbe5fdbe11b4 |
| Outer and inner CRC checks | PASS | PASS |

[Original artifact](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/artifacts/15240603382), [combined artifact](https://github.com/Neup123/kasm-chrome/actions/runs/46330717450/artifacts/15337672572).
Both measured outer hashes match the respective Actions inventory digest.
Both measured inner hashes match their independently retrieved verifier logs:
[140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419)
and [141559645677](https://github.com/Neup123/kasm-chrome/actions/runs/46330717450/job/141559645677).

## Payload identity

Read every member of both XPIs. Both have exactly seven entries and identical
uncompressed bytes by name, including the manifest. Independently computed
Git blob SHA-1 (blob header, length, NUL and file bytes) from the combined
archive and matched each against the file metadata fetched at the immutable
[combined source](https://github.com/Neup123/kasm-chrome/tree/537ac04bc69b0a53fd489d57a22aa2dbd0124d9d/extension).

| Entry | Bytes | Git blob SHA-1 |
| --- | ---: | --- |
| LICENSE | 1071 | fb698beea6cd2d6dc5001c794325cde723428230 |
| background.js | 495 | b9031b035e77e1f933d529967b386226b3622ee6 |
| content.js | 41667 | 50638e3cf506947d5aad4a8539d3d2f85fdeadae |
| manifest.json | 955 | bac18e5a82a93f3319149947ba00f8d57c015320 |
| core.js | 8522 | 3a03491644edfb512ff1b3abc4cac6d3a5cdcd4a |
| transport.js | 9006 | 041c5698c039e30d062206308aa7d588c4ee76d5 |
| protocol.js | 8914 | d149897d904ce57eb9f7cedc1b6ebe429de319d1 |

The independent member comparison also found identical compressed member bytes
by name. The whole XPIs are NOT byte-identical: ZIP DOS timestamps differ
(2026-11-28 00:52:46 versus 2026-11-30 00:45:12), and the local and central
directory member orders differ. Zeroing the timestamp fields alone leaves
9112 differing byte positions. No deterministic whole-archive reproduction
claim is made. Payload identity does not require the two archive hashes to
match, and any future signing/provenance record must identify the exact
chosen archive, not interchange the two digests.

## Local verifier execution

Retrieved the [verifier source](https://github.com/Neup123/kasm-chrome/blob/537ac04bc69b0a53fd489d57a22aa2dbd0124d9d/scripts/verify-xpi.py)
and copied it into a temporary local directory. Independently verified the
copy's 4857-byte Git blob SHA-1 equals
0df07b7cfb9f345e25401db66503e8d42d1f0668 before running it.

The temporary source directory was reconstructed from the seven archive
members **after** matching every member's Git blob to the repository.
Thus local source identity is grounded in the remote Git blob metadata;
this is not an independent full Git checkout or independent enumeration
of the entire extension tree. The existing CI verifier compared the
full checked-out source inventory.

Executed the unchanged verifier against the downloaded combined XPI:
normal mode exit 0, version 0.1.4, source_files_match=true,
signature_entries_present=false, cryptographic_trust_verified=false;
signature-required mode exit 1 with the exact message:

    Artifact verification failed: AMO signature entries are missing; unsigned image builds are blocked.

This is positive evidence of the intended release gate refusing this
actual unsigned artifact, not failure of the unsigned candidate's payload.
The retained signed metadata at the combined source still names 0.1.3,
SHA-256 06daaffce4d70e47568a33bee00c15ab4df5231f754fee0ec9eefbee0deb3d46,
channel unlisted. It cannot certify the downloaded 0.1.4 artifact.
No signing operation or signed archive replacement was performed.

## Disposition

PASS for independent downloaded archive integrity, seven-member source
identity, payload compatibility between #19 and #37, and unsigned
release-gate rejection. The combined source CI still reports 113/113
Node and 3/3 Python tests (no new full suite run in this reconciliation).

A source-matching signed 0.1.4 package, cryptographic browser acceptance,
Docker execution of the combined stack and deployed criteria remain
unproven. All eight deployed criteria remain NOT RUN (not FAIL): policy
installation, visible named containers, actual ChatGPT tab, read/type/send,
restart/reconnect, independent sessions, external proxy authentication,
rollback and volume preservation. The deployed and signing gates remain
closed. No live access, credential retrieval, workflow dispatch, deployment,
restart, rollback, merge or existing file replacement occurred.
