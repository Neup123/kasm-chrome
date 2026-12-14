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
turns off extension signature enforcement and blocks other extensions. It uses
the dedicated ESR profile at /esr-profile, preserving that volume on upgrades. The private extension remains source-verified, not AMO-verified.
The test uses a separate internal network, synthetic credentials and new volume;
no host ports or production resources are used. No AMO keys are required.

Run: on a disposable Linux Docker runner with CI=true, run
`bash scripts/run-esr-smoke.sh`. CI runs this automatically on the experiment
branch. It tests the real ESR process and policy-installed extension via the
existing authenticated HTTP and WebSocket driver, two isolated cookie/storage
sessions, type/click/readback, wrong-context rejection, and restart persistence.

Limitations: no real ChatGPT account, no KasmVNC GUI click inventory, no Coolify
production routing or existing profile migration. An ESR downgrade of the
release profile is not approved; test with a new profile only. Do not promote
until the smoke run is green and separate Coolify/Authelia and backup checks
are complete. The Kasm base is a rolling tag; capture the tested image digest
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
