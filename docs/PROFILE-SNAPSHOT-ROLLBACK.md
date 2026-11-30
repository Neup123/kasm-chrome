# Profile snapshot rollback runbook

Status: proposed operator procedure, supported by disposable unsigned ESR evidence; not an authorization to deploy, sign, access live sessions, or perform a rollback. Deployed acceptance remains NOT_RUN. Read [deployment preflight and acceptance](DEPLOYMENT.md), [operator guide](OPERATIONS.md) and [isolated Release acceptance](RELEASE-ACCEPTANCE.md) first. This runbook proposes a stricter profile recovery gate for the rollback section of the deployment guide: do not assume that the old image alone restores the old extension. Existing guides and runtime configuration are unchanged in this draft.

## 1. Decision and scope

The controlled experiment in [draft PR #43](https://github.com/Neup123/kasm-chrome/pull/43) demonstrated that an upgraded Firefox profile can retain an active newer extension after replacing its browser image with the prior image. HTTP 200 and a ready bridge are insufficient if the extension version is wrong.

For an extension-changing upgrade, a verified pre-upgrade snapshot paired with the exact prior image and deployment configuration is a mandatory go/no-go gate. Recover into a separate empty volume and verify before authorizing cutover. Never downgrade an upgraded profile in place as the default recovery procedure; never edit extension metadata, disable signature enforcement, or relax exact-version checks to obtain a pass.

| Environment | Profile storage | Evidence / boundary |
| --- | --- | --- |
| Disposable ESR CI | Fresh named volume mounted at `/esr-profile` | Executed unsigned 0.1.3 to 0.1.4 and snapshot rollback on Firefox ESR 153.8.0. |
| Isolated signed Release | Application-scoped `acceptance-profile` mounted at `/home/kasm-user` | Actual resource name must be inspected; separate managed/API/gateway-auth volumes; no production profile or copied sessions. Not tested by #43. |
| Production | External `KASM_PROFILE_VOLUME` mounted at `/home/kasm-user` | Preserve actual existing mount and network identities; private backup and approved deployment API only. Not tested by #43. |

The ESR harness is a disposable test, not a production backup utility. Its hardcoded paths, synthetic markers, temporary archive and cleanup are not a production recipe. A real home volume can contain multiple Firefox profiles and other state; identify the actual active profile and archive the complete approved home volume, not just selected database files. Do not copy isolated credentials or session data between environments.

## 2. Pre-upgrade gate (all required)

1. Obtain explicit authorization for the exact environment, maintenance window, permitted test contexts, and backup/restore/cutover scope. Confirm the approved management and private backup channels are available. If either is closed, stop. Do not substitute another channel.
2. Quiesce automation and user writes; allow outstanding commands to finish or record their uncertain outcomes. Do not replay pending sends or approvals. Record the start of the write freeze in UTC. Keep access restricted until validation and the cutover decision.
3. Privately capture the prior source commit, exact browser/driver and other applicable service image IDs or digests, signed XPI identity/hash and expected extension version, browser version, deployment settings, service/mount/network identities, ownership/permissions, route/TLS/auth configuration and secure-reference names only. Confirm the prior images and settings are actually recoverable; a rolling tag is insufficient. Verify the signed package against its matching source with the existing canonical verifier; signature structure is not Mozilla trust.
4. Verify the prior installation is active, not app- or user-disabled, and that authenticated status returns HTTP 200 with bridge state ready AND the exact expected extension version. For a signed Release, require stock Firefox to accept the signature and activate the intended add-on. Do not use the unsigned ESR signedState value as the Release criterion.
5. Record exact names and cookieStoreIds of authorized test identities and independent nonsecret persistence markers. Establish a successful same-version restart/readback without reseeding, with the same mount and IDs. Verify profile writes have reached the intended mount; allow orderly flush and shutdown. A sleep alone is not proof of durability.
6. Stop the browser through the approved mechanism, confirm the process has terminated and no other writer mounts the profile. Record the snapshot cutoff UTC. Capture the complete stopped source with a read-only mount using the approved private backup mechanism. Preserve ownership, modes, links and required metadata; verify actual restore-tool support for any filesystem-specific metadata. Keep archive and manifest private, encrypted at rest and in transit, access-restricted and retained under the approved policy. Do not publish cookies, localStorage, profile contents, secret values or raw logs.
7. Verify nonempty archive, SHA-256 against its recorded trusted manifest, readable archive and expected profile contents. Record private archive reference, checksum, cutoff, source identity, expected image/version and backup-tool result. A checksum alone is not a restore test. Restore into a newly allocated distinct empty volume with no automatic copy-up, using a read-only archive; verify ownership, permissions and contents. Compare the stopped source with its archive and confirm it is unchanged.
8. With the prior image and matching configuration, validate the restored copy using the checks in section 5. Keep it isolated from active user traffic, real accounts and the original profile. Do not start a second Firefox on the same volume or expose a second public route. The restore test must not trigger real sends or pending work. If the approved environment cannot provide this isolated verification, stop rather than invent a substitute.
9. Record the restore test result and the authorized recovery-point decision (section 3). Only then may a separately authorized upgrade proceed. Missing evidence, failed integrity/readback, unexpected mount or version, unavailable prior image or unapproved data-loss exposure is NO-GO. Do not replace the known-good archive with a post-upgrade backup.

## 3. Recovery point and post-snapshot changes

Snapshot rollback restores the state at the recorded cutoff, not the latest state. The interval from that cutoff until the upgraded profile is stopped is the potential loss window for local profile changes: cookies, localStorage, tabs, container changes, preferences, extension state and other browser data. Server-side actions such as sent messages, approvals and account changes are not undone by a local profile rollback. Their outcome may be uncertain; never automatically resend or replay them.

Before upgrade, agree the acceptable recovery point and write-freeze scope. Prefer a write freeze until the upgrade is accepted; do not assume zero loss merely because the application was quiesced. If post-snapshot changes occurred or cannot be ruled out, preserve the upgraded profile and, after stopping it, take a separately named private incident snapshot with its own checksum and cutoff. Never overwrite the pre-upgrade archive.

| Situation | Required decision |
| --- | --- |
| No post-snapshot writes established | Record evidence and proceed only within approved rollback scope. |
| Known or possible post-snapshot changes | Record the affected interval, categories and uncertainty privately; obtain explicit acceptance of the recovery point before switching the active mount. |
| Loss not acceptable or recovery point unknown | Keep writes paused; retain both copies and escalate for a separately approved forward fix or application-specific reconciliation. Do not perform destructive rollback. |
| Server-side action may have completed | Verify outcome through the authorized application interface before any manual retry; no automatic replay. |

Do not merge Firefox profile databases, cookies, extension records or storage directories across versions. No cross-version merge/replay mechanism has been validated. Any recovery of newer changes is a separate task with its own authorization and evidence. Retain the upgraded volume and incident snapshot until the owner approves disposition under the retention policy; do not delete them as part of this runbook.

## 4. Rollback execution (only after approval)

1. Freeze writes and disable automatic deployment/racing restarts through the approved management procedure. Record the failure and last known good state. Confirm exact target and current runtime identities; stop the candidate and verify no writer remains. Preserve the upgraded volume and incident snapshot as described above.
2. Select the matching prior image(s), source/deployment settings and pre-upgrade archive. Reverify archive integrity and prior artifact identity. Do not use a mutable tag, current source checkout, or archive from a different environment as a substitute.
3. Allocate a separate empty recovery volume, distinct from both original and upgraded volumes. Verify its actual identity and emptiness before extraction. Restore from the read-only verified archive, preserving metadata; check contents, ownership and permissions. Do not extract into a live or nonempty profile.
4. Stage the prior image and matching settings, including the verified network, route/auth and secure references. Use the approved management API and exact supported configuration; no UI workaround. The proposed separate-volume cutover is a deliberate mount change, not the existing unchanged-volume deployment invariant. Obtain explicit approval of the new mapping and verify the actual deployment platform supports it; otherwise stop. Never silently change `KASM_PROFILE_VOLUME`, create a replacement for a missing external volume, or repurpose an unrelated application-scoped volume.
5. Start exactly one browser against the recovery copy in the authorized validation scope. Keep user traffic and automation paused. Verify actual image, mount and network identities; run section 5. If any check fails, stop the recovery instance, preserve all copies, record the failure and escalate. Do not switch traffic or claim recovery.
6. After all required checks and the recovery-point decision pass, explicitly authorize cutover to the verified recovery copy with the prior image and matching settings. Confirm only one active writer, read back actual mapping and repeat the required checks through the approved route. Record original, upgraded and recovery volume identities separately. Do not mark the deployed mount-identity criterion PASS merely because a different volume has been restored; record the deliberate mapping change and obtain the corresponding deployed acceptance evidence.
7. Resume authorized work only after the owner accepts the recovery result. Retain both source copies and archives; do not run `docker compose down -v`, delete volumes, or perform cleanup of retained recovery material without separate approval. Redeploy a corrected signed release only through the normal release gates and a new verified snapshot.

## 5. Recovery validation and evidence record

Record PASS, FAIL or NOT_RUN for each check; any required FAIL or NOT_RUN prevents operational acceptance. For disposable tests, synthetic fixture markers are sufficient for the persistence check only. For deployed acceptance, use the actual authorized environment and its existing acceptance matrix; never count a fixture as real ChatGPT or UI evidence.

| Check | Required evidence |
| --- | --- |
| Artifact and runtime identity | Expected and observed image IDs/digests, browser version, source commit, matching signed XPI/hash where applicable; actual mount and network identity. |
| Installed extension | Expected version equals observed version; active true; appDisabled false; userDisabled false; actual signature acceptance appropriate to the browser. |
| Authenticated bridge | HTTP 200; state ready AND extensionVersion exactly equals prior version. Driver health alone is insufficient. Record sanitized fields only. |
| Authentication and routing | Existing production 302 Authelia wall and API denial, private WS/fixtures, gzip and TLS preserved; isolated Release instead requires its documented gateway and port 1004 auth behavior. No public driver port. |
| Named identities | Both expected exact names and original cookieStoreIds; list existing identities, do not recreate or guess. |
| Independent persistence | Open the bare fixture URL in each pre-established authorized test context without query or reseeding; verify each original cookie AND localStorage marker, no cross-context leakage. Use fresh tab IDs and approved test contexts only. |
| Recovery integrity | Archive checksum, initially empty distinct restore volume, ownership/mode checks, source retained and unchanged comparison; preserve upgraded copy. |
| Post-cutover behavior | Exact active mapping and repeat readiness, routing and readback; authorized deployed acceptance checks separately recorded. No unauthorized send, login or real account action. |

Private record fields: run ID, UTC timestamps, environment and approval reference, snapshot cutoff and potential loss interval, source/prior/candidate/recovery identities, artifact and archive hashes, secure-reference names (not values), validation outcomes with sanitized evidence links, data-loss decision, unresolved actions, cutover approval and retention disposition. Public GitHub evidence contains only nonsecret synthetic results or sanitized references, never backup bytes or actual profile data.

## 6. Reproducible evidence and limitations

Immutable test source: [controlled shell harness](https://github.com/Neup123/kasm-chrome/blob/644a0eb60bcfd36f5b0479381caff300cbe5c01a/scripts/run-esr-smoke.sh), [fixture](https://github.com/Neup123/kasm-chrome/blob/644a0eb60bcfd36f5b0479381caff300cbe5c01a/scripts/esr-smoke.js), [workflow](https://github.com/Neup123/kasm-chrome/blob/644a0eb60bcfd36f5b0479381caff300cbe5c01a/.github/workflows/validate.yml). Reuse the existing controlled disposable harness for synthetic regression; no new recovery engine or production command is introduced here.

[Run 46366022412](https://github.com/Neup123/kasm-chrome/actions/runs/46366022412), [runtime job 141671803950](https://github.com/Neup123/kasm-chrome/actions/runs/46366022412/job/141671803950), completed success on 2026-11-30 UTC. Exact review head 644a0eb60bcfd36f5b0479381caff300cbe5c01a; tested merge 9f48217b000670eb3651cf9d4bd7dd6c790d4eb0; zero file differences. Prior source fc1c636410f2bf1b7973ff7d612c77759ed3698b. Runtime logs independently retrieved and source assertions inspected.

| UTC | Observed stage |
| --- | --- |
| 06:25:47 | PRIOR_RESTART_RESULT PASS; A/B markers PASS |
| 06:26:05–06 | Stopped read-only archive checksum verified; distinct empty volume restored |
| 06:26:10 | PRIOR_RESTORE_RESULT PASS; A/B markers PASS |
| 06:26:20 | UPGRADE_RESULT PASS; A/B markers PASS; installed and bridge version 0.1.4 |
| 06:28:24 | DIRECT_ROLLBACK_RESULT FAIL exit=1; installed 0.1.4 active, appDisabled/userDisabled false, signedState 0; HTTP 200 ready 0.1.4 despite prior image |
| 06:28:26–31 | Second empty volume restored; SNAPSHOT_ROLLBACK_RESULT PASS; A/B markers PASS; installed 0.1.3 active, appDisabled/userDisabled false, signedState 0; HTTP 200 ready 0.1.3 |
| 06:28:32 | profile.tar: OK; original source volume retained and archive comparison unchanged |

Direct downgrade was intentionally a diagnostic failure; it did not count as a successful rollback or prevent the independent recovery branch. The other strict readbacks gated the final exit. The earlier [PR #41](https://github.com/Neup123/kasm-chrome/pull/41) direct failure and [PR #42](https://github.com/Neup123/kasm-chrome/pull/42) upgrade marker timeout remain historical evidence. The latter did not recur after adding durability and restore controls; its unique cause was not isolated. The exact internal Firefox policy decision path was not traced.

Not established: signed Release rollback, real home-volume metadata coverage, actual private backup retention/encryption, actual deployed mount cutover or routing, recovery of post-snapshot changes, real ChatGPT behavior, browser-version downgrade, individual cleanup deletions, or independent retrieval of archive bytes. The eight deployed checks remain NOT_RUN. This is a documentation proposal, not a new execution or a change to the closed deployment/signing gates.
