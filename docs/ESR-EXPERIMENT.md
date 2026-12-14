# Managed private Firefox ESR deployment

The approved private ESR path builds the unsigned extension directly from
reviewed source, without AMO credentials or a pre-existing signed artifact.
The separate Firefox Release path retains its signature requirement. Mozilla documents unsigned extension
installation on ESR, the locked preference, and extension allowlisting:
https://extensionworkshop.com/documentation/enterprise/enterprise-distribution/
https://mozilla.github.io/policy-templates/
https://support.mozilla.org/en-US/kb/install-firefox-linux

The image uses the existing Kasm base and startup loop, official Mozilla APT
packages with checked repository key, the existing extension build and verifier,
and derives its policy from the production policy. Only the experimental image
turns off extension signature enforcement and blocks other extensions. The isolated Compose explicitly selects /esr-profile. Production ESR explicitly selects the existing profile within the external
home volume at /home/kasm-user. The private extension remains source-verified, not AMO-verified.
The test uses a separate internal network, synthetic credentials and new volume;
no host ports or production resources are used. No AMO keys are required.

Run: on a disposable Linux Docker runner with CI=true, run
`bash scripts/run-esr-smoke.sh`. CI runs this automatically on the experiment
branch. It tests the real ESR process and policy-installed extension via the
existing authenticated HTTP and WebSocket driver, two isolated cookie/storage
sessions, type/click/readback, wrong-context rejection, and restart persistence.

Limitations: no real ChatGPT account, no KasmVNC GUI click inventory, no Coolify
production routing or existing profile migration. The production migration is approved; it requires a verified compatible
existing profile, restorable backup and rollback preflight. Native downgrade
protection is on by default; a scoped explicit opt-in is available. Do not run Release and ESR concurrently against
the same volume, driver alias, public routes or port. The disposable smoke uses a synthetic home mount and explicit copied-profile
startup; it does not establish the live profile path or version compatibility. The Kasm base is a rolling tag; capture the tested image digest
before any promotion. State machine implementation is unchanged; the smoke
test exercises the existing API and state transitions.

The fixture cookie is persistent for one hour (rather than a session cookie).
The smoke test checks that both synthetic markers are committed to the mounted
profile before the browser container is restarted. It then verifies that the
original named container identities still exist and reads their cookie/storage
values without recreating the identities or reseeding either marker.

## Existing Coolify stack

The deployment recipe is `/docker-compose.esr-test.yml`, retained from the
existing deploy/esr-coolify branch without changes. It uses the same service
names firefox and driver, image tag input, esr-profile volume, internal-only
network, secret sources and policy path. Build from the reviewed integration
candidate after normal CI. No signed XPI or AMO authentication is needed for
this path. No migration of a standard Firefox Release profile is implied.
Before changing the existing application revision, verify actual mounts and
recoverable profile backup and rollback image; preserve all existing storage
and secure references. A source build or disposable CI result does not prove
an upgrade of the running Coolify application. The ESR smoke additionally
checks the installed add-on record, unsigned archive, exact installed XPI
hash and active flags at first boot and after browser restart. It prints only
synthetic profile metadata, not browsing data or secrets.

## Production migration

`docker-compose.esr.yml` differs from `docker-compose.yml` only in the
Firefox Dockerfile path, required KASM_FIREFOX_PROFILE and optional
KASM_ALLOW_DOWNGRADE environment inputs. The whole parsed configuration is checked for equality after those
substitutions. It uses the original external home
volume, external network, routes, port, secrets and service names. The image guards native explicit profile selection, without a fresh-profile
APP_ARGS default.
Stop the old application before starting the replacement, verify that the
exact previous profile and named container IDs are selected (do not create a
replacement profile), and verify session and driver access. If Firefox chooses
another profile or fails despite the approved opt-in, stop and restore from
the approved backup; never change compatibility files on the live profile. Keep the old image and profile backup until
acceptance completes. The isolated ESR stack remains a separate test recipe.

### Source pin failure prevention

See the in-place source-selection preflight in [DEPLOYMENT.md](DEPLOYMENT.md).
The branch, full immutable commit and Compose path must be updated together.
A successful isolated deployment of an older pin does not validate production
profile migration. Keep the existing production application and verified home
volume; do not attach the same profile to two running browsers.

## Explicit profile selection after a fresh-profile cutover

Release and ESR use per-installation profiles; a home volume alone does not
select the old profile. Production Compose requires KASM_FIREFOX_PROFILE,
relative to /home/kasm-user, taken from the live Release about:support Profile
Directory. Startup selects this exact existing path with native -profile;
it refuses missing/invalid/incomplete targets and conflicting APP_ARGS.
No directory creation or registry rewrite. The optional native downgrade
flag is restricted to an explicitly selected existing profile. Isolated
APP_ARGS=-profile /esr-profile remains a separate test-only option.
The disposable integration seeds a real ESR-compatible donor, stops it,
copies its data into a Release-shaped path in another home volume, then opens
that exact copy and verifies original IDs and markers without reseeding.
This tests profile selection and the native downgrade gate using a synthetic
160.0.1 LastVersion marker, not actual newer Release database formats.
Read live Release version/path and confirm compatibility before cutover.

Kasm upstream release/1.18.0 install_firefox.sh creates the profile named
`kasm`, selects `.mozilla/firefox/kasm` before Firefox 147 and
`.config/mozilla/firefox/kasm` from 147 onwards, and associates a dedicated
installation hash in profiles.ini. See https://github.com/kasmtech/workspaces-images/blob/release/1.18.0/src/ubuntu/install/firefox/install_firefox.sh .
The test uses the newer Kasm layout with a Release installation mapping;
the exact live directory still comes from about:support, not the upstream
recipe alone. Native process arguments and existing fixture data both prove
selection in CI. The donor is compatible ESR data with a synthetic newer-version
marker, not data actually written by Release 160.0.1.

The migration fixture copies the initialized synthetic Kasm home (including
.bashrc and desktop configuration) as well as the populated Firefox profile.
Kasm's default-profile startup uses .bashrc to distinguish existing homes;
copying only Firefox files does not represent an existing Kasm home.

## Explicit native downgrade opt-in

KASM_ALLOW_DOWNGRADE defaults to 0; only 1 adds Mozilla's documented
--allow-downgrade argument to a validated existing profile. Other values,
conflicting APP_ARGS and global MOZ_ALLOW_DOWNGRADE are rejected. No marker
rewrite is performed at runtime. Mozilla warns about profile corruption:
https://support.mozilla.org/en-US/kb/dedicated-profiles-firefox-installation .
The disposable fixture changes only LastVersion to 160.0.1, checks the
negative 503 control with opt-in absent, and then checks native ESR 153
startup, original data/identities and extension bridge with opt-in enabled.
Do not treat this synthetic marker test as proof that all Release 160
storage formats are compatible. Back up the entire existing profile before
any live opt-in; remove the opt-in after acceptance.

## Container data compatibility before Firefox startup

Firefox 160.0.1 writes containers.json version 8; ESR 153.9.0 accepts version 6 and resets identities/deletes container data on unknown versions. Both exact source tags use cookie schema 17. See Mozilla ContextualIdentityService.sys.mjs and CookiePersistentStorage.cpp at FIREFOX_160_0_1_RELEASE and FIREFOX_153_9_0esr_RELEASE. The ESR image is limited to the reviewed 153 series. The explicit-profile selector validates the browser generation, SQLite schema metadata (no cookie rows), identity IDs and counter, private identities, and known fields. Schema 6 is read-only. With existing downgrade opt-in, schema 7/8 is translated to 6, restoring the known default label IDs, retaining all numerical IDs, names, icons and colors, and saving the original metadata in a private local file before atomic replacement. Nonempty site associations, policy containers, unknown versions/fields, missing identities or incompatible cookie schemas stop startup; do not bypass the guard. This deliberately does not pretend to support arbitrary future Firefox versions. No cookie export, storage remap, or session recreation. Take a consistent offline full profile backup before any version downgrade. CI uses synthetic version-8 metadata on ESR-origin session data and tests same original IDs and cookie/localStorage across conversion and restart with downgrade opt-in removed. It does not prove a real ChatGPT login or all newer storage formats; server-side session expiry is outside this guard. Already-deleted sessions cannot be restored by this code.

## Driver ledger prerequisite

The driver requires an initialized project-scoped private ledger before first
startup; see [Deployment](DEPLOYMENT.md#one-time-ledger-provisioning-new-acceptance-stream-only).
Do not reuse the production ledger or browser profile. This is separate from
any Release signature or authenticated ChatGPT acceptance gate.
