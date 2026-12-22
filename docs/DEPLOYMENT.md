# Deployment and live acceptance

## Private ESR deployment path

Production ESR uses `/docker-compose.esr.yml` and `firefox/Dockerfile.esr`,
with an unsigned source-built and source-verified local extension. It retains standard production topology, changes the Firefox recipe and
requires KASM_FIREFOX_PROFILE, the exact existing profile directory relative
to the mounted /home/kasm-user. The
isolated test application retains `/docker-compose.esr-test.yml` and its
explicit test profile. AMO signing and stock Release signature acceptance are not
gates for that path. Preserve the existing production home profile, service
identities, network, secrets and derived policy; verify profile compatibility,
backup and actual mount identity before upgrading. Stop the old application
before starting its replacement, never share the live volume/port/routes.
Verify actual profile selection before using it. Downgrade protection is on by default.
For an explicitly approved downgrade on a verified restorable copy, set
KASM_ALLOW_DOWNGRADE=1 to pass the native --allow-downgrade flag for that
exact existing path. It can cause irreversible profile-format data loss;
a successful fixture test does not prove live profile compatibility.
Read the running Release browser's about:support Profile Directory before
cutover. Supply its path relative to /home/kasm-user in KASM_FIREFOX_PROFILE.
Kasm's normal seeded directory is .config/mozilla/firefox/kasm (147+) or
.mozilla/firefox/kasm (older); confirm the actual value in about:support.
Do not guess a leaf name from profiles.ini, use the new default ESR path,
or modify registry/compatibility files. The startup guard refuses absent,
invalid, incomplete or symlinked paths before launching ESR. See [ESR deployment](ESR-EXPERIMENT.md). The instructions
below for standard Firefox Release retain their original signature gate.

### ESR in-place source selection and cutover

Coolify stores the selected branch, `git_commit_sha` and Compose location
independently. Changing only the branch and Compose path does not clear an
old explicit SHA. Update all three in one configuration operation, without
instant deployment, using the existing production application, not a clone.
Pin the full reviewed candidate commit (not main or an old ESR revision).
Read the three values back before deploying. Run the existing checker from a
local checkout of the reviewed branch:

```bash
python3 scripts/check-compose.py --esr-source '<read-back branch>' '<read-back full commit SHA>' '/docker-compose.esr.yml'
```

The check compares the actual local Git branch and HEAD, rejects stale pins,
and validates source parity. It does not retrieve Coolify settings or verify
the remote mount. Use the same production KASM_PROFILE_VOLUME value and
verify it matches the actual existing home mount. Do not copy the isolated
application's environment or profile. A separate application may point to a
different volume; an old ESR commit may use /esr-profile regardless of that
variable. Verify the actual previously selected Firefox profile and ESR
compatibility on a restorable copy before cutover. Keep downgrade protection
on unless the exact migration is approved and a recoverable backup exists.
Never let a new default profile pass as a migration. Preserve the existing
routes, external network and secret references. Use a unique reviewed image
tag, confirm rollback images and backup, then deploy without cache and
verify the import log's exact SHA before evaluating runtime readiness. On a
failed checkout, stop; no browser/profile diagnosis is implied.

## Status and release gates (standard Firefox Release)

This guide is an executable handoff for the deployment agent. It is not a
claim that an image has been built or that the production acceptance checks
have passed. The acceptance record must contain live evidence for every gate
below. Unit tests, source inspection and a successful build are separate
evidence classes.

The source lives at <https://github.com/Neup123/kasm-chrome>, branch
`feat/firefox-agent-driver`, Compose path `/docker-compose.yml`, base directory
`/`. Deploy the exact reviewed commit from that branch through the Coolify API.
Do not merge merely to deploy. No Coolify UI save action is part of this guide.
Leave any existing unsaved UI form alone.

Three gates must complete before the first production mutation:

1. Run the local functional suite and the deployment source check.
2. Obtain the AMO-signed XPI and validate it against the exact source and release
   metadata. Do not change the signed archive after signing.
3. Read the live application's settings and runtime resource identities, record
   rollback data privately, and confirm a usable deployment API connection.

If a read fails at the connector/tunnel, an API permission check returns 403, a
secret source is unavailable, or an actual volume/network name is unknown,
stop deployment and report the specific blocker. Do not use the Coolify UI to
work around the failure. Source preparation can continue while deployment is
blocked.

## Why startup remains unchanged

`firefox/Dockerfile` retains
`kasmweb/firefox:1.18.0-rolling-weekly` as the final base. It does not define
`ENTRYPOINT`, `CMD`, a new browser profile, debug flags, or a replacement
`custom_startup.sh`. The inherited Kasm startup continues to handle
`APP_ARGS`, `LAUNCH_URL`, the persistent home and the browser restart loop.

Kasm's published `release/1.18.0` base Dockerfile declares this entrypoint:

```json
["/dockerstartup/kasm_default_profile.sh", "/dockerstartup/vnc_startup.sh", "/dockerstartup/kasm_startup.sh"]
```

The source default command is `["--wait"]`. Before building, inspect the actual
base image and compare these values, its user and the Firefox executable.
The rolling tag can change; source inspection alone does not prove the current
registry image. Preserve the currently deployed image ID/digest for rollback.

The custom image copies `firefox/policies.json` to
`/etc/firefox/policies/policies.json`, the location documented by Kasm.
`ExtensionSettings` force-installs `kasm-agent@chabad.gr` from
`file:///opt/kasm-driver/companion.xpi`. No public download endpoint is needed.
The policy enables container identities and their UI, but does not create
another profile or replace the existing container list.

The build's first stage runs the canonical XPI verifier and copies only the
validated archive into the final image. A missing signed archive, mismatched
source or mismatched recorded hash stops the build. Signature-file presence
and a matching hash are structural checks; the definitive Mozilla trust check
is stock Firefox Release accepting and activating the extension at first boot.

## Runtime secrets and nonsecret settings

Secret values must travel from the approved secure vault to the deployment
environment. They never belong in Git, an issue, chat, Docker build arguments,
an image layer, an XPI, screenshots or command logs. Do not run a configuration
command that prints resolved secrets into a recorded console.

| Name | Kind | Destination and purpose |
| --- | --- | --- |
| `VNC_PW` | Existing secret | Preserve the current Kasm value and its existing secure reference. |
| `DRIVER_MANAGED_STORAGE` | New secret | One complete native managed-storage JSON document, used by Firefox and the driver. Contains the shared WS token. |
| `DRIVER_API_KEY` | New secret | Distinct long random key, mounted only into the driver. Agents send it as `X-API-Key`. |
| `AMO_JWT_ISSUER` | Signing-only secret | AMO Signing API credential; never needed at runtime. |
| `AMO_JWT_SECRET` | Signing-only secret | AMO Signing API secret; never needed at runtime. |
| `DRIVER_IMAGE_TAG` | Nonsecret | Unique immutable release tag, preferably the reviewed commit SHA. Never reuse a previous release's tag. |
| `KASM_PROFILE_VOLUME` | Nonsecret | Exact existing Docker volume mounted at `/home/kasm-user`; inspect it, never guess it. |
| `KASM_DRIVER_LEDGER_VOLUME` | Nonsecret | Stable separate Compose-managed named volume for the driver ledger. Must not be the browser profile volume. |
| `KASM_DRIVER_LEDGER_BOOTSTRAP` | Nonsecret | `1` only for first deployment of a confirmed new volume; set to `0` afterward (default). Existing valid ledgers reopen with either value. |
| `KASM_DOCKER_NETWORK` | Nonsecret | Exact existing network shared by the browser and the Traefik proxy; inspect it first. |
| `DRIVER_PUBLIC_HOST` | Nonsecret | Existing browser hostname only, with no scheme, path or port. |
| `TRAEFIK_HTTPS_ENTRYPOINT` | Nonsecret | Copy the current HTTPS entrypoint name. |
| `TRAEFIK_CERTRESOLVER` | Nonsecret | Copy the current working certificate resolver name. Stop if the site uses a different certificate arrangement; adapt and test that arrangement rather than inventing a resolver. |
| `BROWSER_AUTH_MIDDLEWARES` | Nonsecret | Preserve the current Authelia and Kasm header-injection middleware chain, in order, without a gzip middleware. |
| `BROWSER_SERVERSTRANSPORT` | Nonsecret | Preserve the current transport used for the Kasm HTTPS backend. |

`DRIVER_MANAGED_STORAGE` has this shape. The token marker is documentation only
and is not a usable credential:

```json
{
  "name": "kasm-agent@chabad.gr",
  "description": "Private Kasm automation bridge configuration",
  "type": "storage",
  "data": {
    "wsUrl": "ws://driver:8080/ws",
    "wsToken": "<securely-provisioned-shared-token>"
  }
}
```

Generate two independent cryptographically random secrets with at least 32
random bytes each, encoded as base64url or hex, inside the approved vault flow.
The API key and shared WS token must differ. The same managed JSON secret is
mounted into both containers, so its WS token cannot drift between two copies.
AMO credentials are requested only after the unsigned package is ready to sign.
If a secure credential-card or vault-write channel is not exposed, state that
blocker; never ask for values in chat or claim an unavailable secure channel.

The Compose secret sources use native `environment:` support. Docker creates
the secret files before container start with UID/GID 1000 and mode 0400:

| Container | File |
| --- | --- |
| Firefox | `/usr/lib/mozilla/managed-storage/kasm-agent@chabad.gr.json` |
| Driver | `/run/secrets/driver_managed_storage` |
| Driver | `/run/secrets/driver_api_key` |

The driver receives the filenames through `DRIVER_MANAGED_STORAGE_FILE` and
`DRIVER_API_KEY_FILE`. Firefox reads the same JSON through `storage.managed`.
No startup wrapper or policy templating is required. The Firefox mount is
outside the persistent home volume. A browser restart reloads managed storage.

Native environment-backed secrets require a writable container filesystem
during Compose injection, so the driver is deliberately not `read_only`.
It runs as UID 1000, drops all Linux capabilities and prevents gaining new
privileges. It has no host port binding and no Docker socket mount.

Recent Coolify versions support vault references such as `{{vault.KEY}}` and
resource secret-manager API endpoints. Verify that the installed version and
existing source support this route. The API reports key names, not secret
values. If unsupported, use the already approved vault-to-deployment channel;
do not create a substitute insecure handoff. Check that the two secret source
variables reach Compose's project environment; a variable inside a service's
environment alone is not the same thing.

## Live preflight: capture before changing anything

Use the existing authenticated Coolify API connection. The API token is
already held by the deployment agent and must not be requested again.

1. Read the application, its settings, current deployment and storage records.
   Confirm the exact resource, service name `firefox`, source repository and
   branch, Docker Compose mode, domain mapping and port 6901. Record gzip as
   disabled. Read only the needed environment key names and secure references.
2. Inspect the running Firefox container's image ID/digest, command, entrypoint,
   user, mounts and networks. The runtime mount at `/home/kasm-user` is the
   authority for `KASM_PROFILE_VOLUME`. Verify it exists and is nonempty. Never
   create a volume merely because the expected name is missing.
3. Identify the exact network used by Firefox and its Traefik proxy. The new
   `driver` service attaches to this same existing network. Verify no other
   container on that network already owns the DNS alias `driver`; do not
   replace or rename another service.
4. Capture the actual browser router, HTTPS entrypoint, TLS certificate
   resolver, middleware chain and Kasm HTTPS transport. Middleware names alone
   are insufficient: verify the referenced objects exist and preserve their
   definitions. No Authelia configuration change is part of this deployment.
5. Record an unauthenticated HTTPS GET to the browser root without following
   redirects. It must return the existing 302 redirect to Authelia. Record
   status and a sanitized destination; do not record session cookies.
6. Save the previous commit/branch, complete recoverable deployment settings,
   image IDs and volume/network identities in the approved private operational
   record. Snapshot the home volume with the approved backup mechanism and
   verify the backup is restorable before the first browser image upgrade.
   Profile backups contain cookies; never commit them or publish their files.
7. Inspect the installed Docker Compose version and test support for
   environment-backed secret injection with UID 1000/mode 0400 and the absolute
   Firefox target path. A parse check alone does not prove the files exist or
   are readable at runtime. Use a harmless disposable fixture secret for this
   check, then remove that fixture container. No production profile is needed.

The Compose declarations mark the existing volume and network `external: true`.
This prevents Compose from silently substituting a new empty resource and
keeps these resources outside the stack's deletion lifecycle. Never run
`docker compose down -v`, delete the profile volume, or allow two Firefox
containers to write the same profile at the same time.

## Build and apply through the API

Run source validation from the repository root:

```bash
python3 scripts/check-compose.py
python3 scripts/check-compose.py --runtime
```

The first command checks source controls. The second also checks nonsecret
parameter shapes in the secure deployment environment and never prints their
values. These are not Docker execution or live security checks.

The secure agent can run `npm run sign:extension` directly. The signing workflow
can also run from a deliberately pushed `sign/**` branch at the reviewed source
after the `amo-signing` environment has its two credentials. Its optional manual
dispatch requires the workflow to exist on the default branch; a feature-only
workflow must not be represented as manually dispatchable before that condition
is met. No signing branch is created before credentials are securely available.

Signing returns `artifacts/kasm-agent-signed.xpi` and
`artifacts/signed-artifact.json`. Download those exact artifacts through the
authenticated GitHub connection and run the canonical verifier against the
reviewed source. Commit only those two final files on the deployment branch
before requesting a Coolify build. They contain the signed public extension
and a hash, never runtime or AMO credentials; `.gitignore` allows exactly those
two release files. Coolify builds a fresh Git checkout, so a signed XPI left
only on a workstation or in a workflow artifact is insufficient. Verify the
new commit still has byte-identical extension source and set `DRIVER_IMAGE_TAG`
to that release commit. Keep AMO credentials out of the runtime environment
and build context. The production build intentionally cannot proceed with
only the unsigned package.

After the signing and preflight gates pass, stage this minimal application
configuration through `PATCH /api/v1/applications/{uuid}` using the actual
installed API schema:

```json
{
  "git_repository": "https://github.com/Neup123/kasm-chrome",
  "git_branch": "feat/firefox-agent-driver",
  "build_pack": "dockercompose",
  "base_directory": "/",
  "docker_compose_location": "/docker-compose.yml",
  "is_raw_compose_deployment_enabled": true,
  "is_gzip_enabled": false,
  "is_auto_deploy_enabled": false,
  "instant_deploy": false
}
```

Do not include domain, port, storage or Authelia fields in this patch. Preserve
the saved domain metadata. Keep automatic deployment disabled during staging
so a source push cannot race the secret/signing gates. Read the settings back
and compare them against the preflight snapshot before starting a deployment.
If the API does not support these fields, stop; do not guess field names or
silently fall back to managed router generation.

Raw Compose mode is required because this file supplies complete stable
Traefik routers. A generated browser router without the existing authentication
chain must not coexist. The browser router routes the unchanged hostname to
HTTPS port 6901 through the preserved authentication/header middleware chain.
The API router has higher priority and matches only `/agent-driver/v1` and
`/agent-driver/v1/…`, with TLS and the driver's own API-key check. `/ws`,
`/fixtures/` and the signed XPI have no external driver route. No driver `ports`
mapping exists. Do not add the driver to Coolify's automatic public domains.

Use the deployment API for the exact reviewed commit/branch, wait for terminal
deployment status, and inspect sanitized build/runtime output. Verify the
actual resulting labels, networks, mounts and published ports, not just source
YAML. Preserve the existing single Firefox process and its home volume.
No deployment step logs into ChatGPT or fills a credential form.

## Live acceptance record

Use a unique run ID and retain sanitized API responses plus desktop screenshots
where UI appearance is required. Never include an API key, WS URL query token,
cookies or personal conversation text in evidence. Mark a check PASS only when
its described deployed behavior was observed; otherwise record FAIL or
NOT_RUN with a precise reason.

| # | Required live check | Evidence required |
| --- | --- | --- |
| 1 | Policy install on the first boot of the custom image | Stock Firefox Release version; unchanged startup; active policy without errors; extension present and active before any manual install; authenticated bridge handshake from that extension. This is the Mozilla-signature acceptance check. |
| 2 | `containers.ensure` creates `ChatGPT 1` and `ChatGPT 2` | Command responses with distinct `cookieStoreId` values and a desktop screenshot showing both container identities. Repeating ensure must reuse the same IDs. |
| 3 | Open `https://chatgpt.com/` in a named container | `tabs.create` response and a desktop screenshot showing the container color/icon on that tab. |
| 4 | Read, type and send in the ChatGPT composer | `tabs.readText` returns page text; `tabs.type` updates the verified composer; programmatic `.click()` on the verified send element submits one explicitly authorized harmless test message. Confirm the composer is empty and the message appears. If login is needed, record NOT_RUN pending the owner's login; never enter credentials. Do not retry failed physical mouse events. |
| 5 | Reconnect after app restart | Record the existing IDs, restart through Coolify, observe a new bridge connection, and run a fresh command successfully without a manual action. Recheck the same container IDs and tabs. |
| 6 | Two isolated simultaneous sessions | Use the driver's internal placeholder pages, with distinct cookie/storage markers in each named container, in the same Firefox process. Reload and verify A does not see B's marker and B does not see A's marker. Do not use real logins. |
| 7 | Authelia wall remains intact | After redeploy and restart, unauthenticated GET to browser root still returns 302 to the same Authelia origin. Unauthenticated API access is denied; external requests cannot upgrade the private `/ws` endpoint. Verify gzip is still disabled. |
| 8 | Rollback and volume preservation | Old image/deployment metadata and usable backup exist; record actual unchanged profile mount identity before/after. Perform a controlled restore of the previous deployment, verify the browser wall and profile data, then redeploy the signed release and verify reconnect. Merely retaining a tag does not prove a rollback rehearsal. |

The owner signs in once per named container after deployment. Those sessions
persist in the existing home volume. Owner login is outside automated
acceptance; the driver must not sign in, obtain a password or handle 2FA.

`tabs.eval` exposes only the packaged read-only probes described in the API
guide. It intentionally rejects arbitrary remote JavaScript to comply with
AMO's self-contained-code requirement. Do not use an unsigned extension or
disable signature enforcement to avoid that constraint.

## Rollback procedure

1. Stop the new application through the API and confirm its Firefox process
   has terminated. Do not delete the application or any storage.
2. Restore the exact preflight source/deployment configuration and prior image
   digest, along with its original router labels/settings. Keep gzip disabled.
   The old repository snapshot may contain stale label names or a gzip label;
   it is not a substitute for the verified live snapshot.
3. Start exactly one Firefox service with the unchanged existing volume and
   network. Verify the 302 Authelia wall and the expected profile data.
4. If an actual profile restore is needed after an incompatible browser
   upgrade, stop Firefox first and use the verified private backup procedure.
   Never create another browser profile as a workaround and never overwrite a
   live profile. Recheck data after the restore.
5. Record the outcome and either leave the working prior deployment active or
   redeploy the corrected signed release through the same API gates.

## Sources and verification limits

- [Kasm Firefox managed policy image instructions](https://docs.kasm.com/docs/latest/how-to/workspaces-sessions/container-workspace/chrome-managed-policies)
- [Kasm release/1.18.0 base image entrypoint](https://github.com/kasmtech/workspaces-core-images/blob/release/1.18.0/dockerfile-kasm-core)
- [Kasm Firefox startup source](https://github.com/kasmtech/workspaces-images/blob/release/1.18.0/src/ubuntu/install/firefox/custom_startup.sh)
- [Firefox ExtensionSettings reference](https://mozilla.github.io/enterprise-admin-reference/reference/policies/extensionsettings/)
- [Firefox native managed-storage manifests](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_manifests)
- [Firefox storage.managed and restart behavior](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/managed)
- [Docker native Compose secret sources](https://docs.docker.com/reference/compose-file/secrets/)
- [Docker secret targets and ownership](https://docs.docker.com/reference/compose-file/container-spec/)
- [Docker environment-backed secret implementation](https://github.com/docker/compose/blob/main/pkg/compose/secrets.go)
- [Coolify Compose raw deployment mode](https://coolify.io/docs/applications/builds/docker-compose)
- [Coolify application update fields](https://coolify.io/docs/api/endpoints/applications/update-application-by-uuid)
- [Coolify vault references and secret-manager API](https://coolify.io/docs/integrations/security/using-secret-managers)
- [Traefik path matching and route priorities](https://doc.traefik.io/traefik/reference/routing-configuration/http/routing/rules-and-priority/)

These primary sources establish supported mechanisms; they do not prove the
installed server versions, the current image digest, an AMO approval, the live
router state or any acceptance result. The live preflight and deployed
acceptance checks resolve those uncertainties.

## AMO authentication-only diagnostic

The protected `amo-signing` environment remains the only signing context.
GitHub environment secrets take precedence over repository and organization
secrets with the same name. Check **Settings > Environments > amo-signing**
for the two names AMO_JWT_ISSUER and AMO_JWT_SECRET and their update times;
update the matched pair in that environment if stale. Never disclose values.
A fresh repository-level pair does not replace existing environment secrets.

Dispatch `sign.yml` on the candidate branch with boolean input
`auth_only=true` to perform a read-only authenticated GET of the AMO upload
resource using the same web-ext 10.8.0 JWT signer and protected secrets.
No upload, signing, artifact publication or deployment runs in this mode.
Use a new dispatch, not a rerun of an older commit. Normal signing retains
`auth_only=false` (default). The wrapper trims outer paste whitespace,
rejects malformed raw credential formats and preserves all internal bytes.
Both entrypoints emit one AMO_CREDENTIAL_SHAPE line before validation, with
fixed issuer prefix class (AMO_USER, JWT_LIKE, OTHER, EMPTY), secret class
(HEX, OTHER, EMPTY), raw and trimmed character lengths, whitespace flags and
format-valid flags. It is not a credential identifier or validity proof.
No literal prefix, value, substring, hash or fingerprint is printed.
UNKNOWN_ISSUER means AMO could not find an active key for the submitted issuer;
its lookup precedes signature verification. Correct shape does not establish
that the issuer is active, current or issued by the production AMO site.

Only fixed diagnostics are emitted: UNKNOWN_ISSUER / INVALID_API_KEY suggest
an inactive or wrong issuer; SIGNATURE_DECODE_FAILED can mean a mismatch or
invalid signature; DEVELOPER_AGREEMENT_REQUIRED and ACCOUNT_DISABLED require
account action; CLOCK_SKEW / TOKEN_LIFETIME / SIGNATURE_EXPIRED require token
or runner-clock investigation. UNCLASSIFIED means the body did not match a
known message, not that credentials were validated. HTTP 200 on the GET
establishes authentication and read permission, not upload authorization or
signing success. No raw response body, JWT, credential or fingerprint is
printed. The auth check does not create or inspect extension versions.

Sources: [AMO JWT authentication](https://github.com/mozilla/addons-server/blob/master/src/olympia/api/authentication.py),
[JWT decoding](https://github.com/mozilla/addons-server/blob/master/src/olympia/api/jwt_auth.py),
[credential generation](https://github.com/mozilla/addons-server/blob/master/src/olympia/api/models.py),
[GitHub secrets precedence](https://docs.github.com/en/actions/security-for-github-actions/security-guides/about-secrets#naming-your-secrets).

## Container data compatibility before Firefox startup

Firefox 160.0.1 writes containers.json version 8; ESR 153.9.0 accepts version 6 and resets identities/deletes container data on unknown versions. Both exact source tags use cookie schema 17. See Mozilla ContextualIdentityService.sys.mjs and CookiePersistentStorage.cpp at FIREFOX_160_0_1_RELEASE and FIREFOX_153_9_0esr_RELEASE. The ESR image is limited to the reviewed 153 series. The explicit-profile selector validates the browser generation, SQLite schema metadata (no cookie rows), identity IDs and counter, private identities, and known fields. Schema 6 is read-only. With existing downgrade opt-in, schema 7/8 is translated to 6, restoring the known default label IDs, retaining all numerical IDs, names, icons and colors, and saving the original metadata in a private local file before atomic replacement. Nonempty site associations, policy containers, unknown versions/fields, missing identities or incompatible cookie schemas stop startup; do not bypass the guard. This deliberately does not pretend to support arbitrary future Firefox versions. No cookie export, storage remap, or session recreation. Take a consistent offline full profile backup before any version downgrade. CI uses synthetic version-8 metadata on ESR-origin session data and tests same original IDs and cookie/localStorage across conversion and restart with downgrade opt-in removed. It does not prove a real ChatGPT login or all newer storage formats; server-side session expiry is outside this guard. Already-deleted sessions cannot be restored by this code.

## Explicit planned ESR shutdown

Recent Firefox storage writes can be lost when a container is stopped abruptly. For a planned stop, quiesce all API clients and browser users, then run `bash scripts/planned-stop-esr.sh FULL_FIREFOX_CONTAINER_ID` on the authorized Docker host (obtain the full ID from the intended Compose project's Firefox service, and verify it before running). It checks the exact running container, invokes the installed local hook as UID 1000, and stops only that same container after verifying normal window close, exit code zero and absence of the selected Firefox parent. A hold in a private per-launch receipt directory prevents the Kasm foreground loop from immediately relaunching the browser. The foreground loop writes the exit receipt and the hook writes the hold: running → hold reserved → normal close requested → verified exit; any refusal or timeout after reservation leaves the hold and requires operator reconciliation. The host command never stops on a failed or missing receipt or changed container boot. Do not retry blindly, remove a hold while Firefox is exiting, close consent dialogs, or force a kill. Do not run with concurrent deploy/restart/launch operations. No automatic Coolify or Compose pre_stop wiring, privileged browser remote debugging, or public shutdown endpoint is added. Normal direct stops or crashes are not covered. The disposable acceptance fixture checks the same explicit production-shaped profile, refusal of a duplicate hold, a newly written marker, verified normal exit, and independent bare-URL readback after recreation in the original container IDs. Real ChatGPT login expiry and power loss are excluded. This adapts the already tested hooks from PR #74/#75 and explicit orchestrator from #76 rather than adding a second shutdown mechanism.

## Durable command acceptance

The driver reserves each accepted request ID in a private SQLite database before
sending any browser command. The only persisted fields are a SHA-256 ID digest,
acceptance timestamp and internal row number. Reservation is append-only:
absent → accepted, with a unique constraint, synchronous EXTRA rollback journal
and transactional commit. Accepted means the ID cannot be dispatched again,
not that the browser action succeeded. Missing, invalid, or uncertain storage
fails closed; no memory fallback or automatic repair. First-start initialization
is allowed only in an empty dedicated mounted volume with explicit opt-in.
The lifetime cap is 1,000,000 IDs (including reads); no automatic expiry or
pruning. Full ledger returns 429 BUSY. Never delete or recreate a ledger to clear
capacity or recover a failure. A new ID for the same action is not deduplicated.
No guarantee for previously accepted IDs from the old in-memory driver,
stale-restored/deleted ledger, storage loss, multiple hosts or actual external
outcomes. On 409 DUPLICATE_ID or an ambiguous timeout/disconnect, inspect actual
state rather than replaying under another ID. On 503 LEDGER_UNAVAILABLE stop
new work and investigate the existing volume; a restart alone is not repair.

### First-start ledger bootstrap

Quiesce clients at cutover and reconcile every ambiguous command from the old
driver before allowing new work. In Coolify set `KASM_DRIVER_LEDGER_VOLUME`
to a new, unused stable name distinct from the existing browser profile.
For this first deployment only set `KASM_DRIVER_LEDGER_BOOTSTRAP=1`.
Compose creates the named volume, and the normal non-root driver startup
requires the actual mount, reserves a private durable initialization marker,
and exclusively initializes SQLite in an otherwise empty directory. No Docker
host shell, separate initialization job, privilege change or credentials are
needed. Unknown files, symlinks, empty/corrupt database, incompatible schema
or a marker without a database are refused; startup never repairs or resets.
An existing valid ledger is opened in place regardless of the opt-in.

Verify the expected volume identity and authenticated `/status` with
`ledger.state=available`, expected initial usage, and bridge ready. Set
`KASM_DRIVER_LEDGER_BOOTSTRAP=0` for subsequent deployments and verify the
configuration. The default is off. Preserve the same volume across all driver
replacements; do not use Compose down --volumes, volume pruning, resource
deletion with volumes, or a new volume name to clear errors. Unlike the
external browser profile, this named volume is Compose-managed, so destructive
volume removal is not prevented by Compose. The opt-in must not remain enabled
after initial acceptance: complete volume loss is otherwise indistinguishable
from a new empty volume. A partial loss with a surviving marker always refuses.

Back up the ledger consistently; restoring an old snapshot can reallow
already accepted IDs and requires explicit operator reconciliation. If rolling
back to the old volatile driver, keep clients quiesced until all outstanding
actions are reconciled and durable protection is restored. Never replay a
previously accepted ID through an older driver. Disposable ESR and Release
acceptance recipes use their own project-scoped volumes and bootstrap on
first normal start. Native smoke uses a fresh volume, rejects five unsafe
startup configurations and recreates the driver with the same volume and
bootstrap disabled, verifying replay denial and fixture persistence.
These checks do not prove power-loss durability, arbitrary storage identity,
or real ChatGPT action outcomes.

## Driver readiness diagnostics and client correlation

Authenticated GET `/status` exposes `result.ledger` with `state`, `used` and
`capacity`. `available` and `full` are derived from the same SQLite sequence
and cap used by reservation; `unavailable` is latched on a failed storage
read/write and reports `used: null`. The latch has one writer and is terminal
for that process. `/healthz` returns 503 for full or unavailable storage; no
browser state, IDs, digests, paths or secret material are exposed there. Status
reads and rejected duplicates do not reserve IDs. HTTP 200 from `/status`
means diagnostics were returned, not that commands are safe to dispatch.
Keep the existing volume and investigate unavailable storage; full capacity
requires an explicit retention/upgrade decision, not ledger deletion. The
CLI generates and prints an ID before sending when omitted, preserves supplied
IDs, verifies successful command-response correlation, and warns that a
transport failure, HTTP 422 browser error (possibly partial execution), or
invalid response may have an unknown outcome. It never
retries or forwards a key to a redirect. Status reports diagnostics with a
successful query exit code independently of command readiness.

## Read-only browser acceptance checker

Use the existing protected CLI environment (HTTPS API URL and key file).
Keep all other clients quiesced. Generate and retain one canonical UUID
locally, and use the exact reviewed extension version and observed baseline
ledger usage. For example, on a fresh ledger:

```bash
python3 scripts/client.py acceptance-before --probe-id "$PROBE_ID" --expected-version 0.1.4 --expected-used 0
# Independently verify the same volume, disable bootstrap and recreate the driver.
python3 scripts/client.py acceptance-after --probe-id "$PROBE_ID" --expected-version 0.1.4 --expected-used 1
```

The before phase requires ready bridge, zero pending commands, available ledger,
successful correlated containers.list and exactly one new entry. The after phase
requires the retained ID to return HTTP 409 DUPLICATE_ID without increasing
usage, then verifies a new read ID and exactly one new entry. The caller supplies
the baseline; a mismatch aborts. There are no automatic retries, no browser
mutations, no raw container identities or response bodies in checker output.
The checker consumes one ledger entry per successful phase. Retain the probe
ID and summary privately. On failure keep clients quiesced and reconcile;
do not generate replacement IDs blindly. This check does not itself restart
containers, verify actual mounts, prove browser session continuity or prove
real ChatGPT effects. Independent runtime inspection remains required.

The CLI prints the supplied or generated request ID before dispatch, escaping control characters. Every non-success command reply is conservatively treated as potentially ambiguous, even if a particular driver rejection was pre-dispatch: intermediaries may return unexpected errors. A failure envelope with HTTP 2xx is invalid. No automatic retry is performed. Status queries preserve their diagnostic exit semantics and JSON output; stderr distinguishes full, unavailable, and missing ledger diagnostics. Stop new commands on these warnings, preserve existing history, and investigate before resuming. No driver protocol or persisted state transition changes.

Acceptance refuses insufficient ledger headroom before any command dispatch: the before phase requires three remaining entries (two probes and at least one entry left afterward); after requires two. This deliberately prevents the checker from filling the ledger or accepting a cutover with no remaining capacity. Locally authored refusal reasons are printed on stderr, while raw transport and remote response details remain suppressed. These checks do not change the driver ledger or its state transitions.

Native ESR CI runs the unchanged Python acceptance CLI before and after the existing dual-container recreation, through a disposable loopback TLS adapter with a one-day synthetic certificate trusted by the CLI. The adapter only permits status and containers.list, forwards actual HTTP codes and authenticated bodies to the real isolated driver, publishes no ports, and is never installed in production. The before receipt supplies the exact retained UUID and counter to the after check before any other commands. This proves native driver/Firefox interoperability and client HTTPS handling, not the production ingress certificate, reverse proxy, real account sessions or production volume identity.

The native Python acceptance fixture also checks the actual CLI's rejection of an untrusted disposable TLS certificate, an incorrect synthetic API key, and a deliberately incorrect baseline. Each negative control must fail, and authenticated status must show unchanged ledger usage. These checks exercise the existing client and driver, not production ingress or trust configuration.

Both status and acceptance use the same ledger diagnostics validator. Unknown states, inconsistent counters, nonpositive capacity, booleans masquerading as counts, and unavailable states without explicit null usage are invalid. Status keeps its query exit semantics and original JSON, but warns operators to stop dispatch; acceptance refuses invalid diagnostics before dispatch. Full includes usage at or above capacity, matching the driver's existing derived state. No persisted state changes.

For a machine-readable, non-consuming dispatch gate, run `python3 scripts/client.py readiness --minimum-remaining 100` with the existing protected HTTPS configuration. Choose a headroom threshold appropriate to the workload (default one). Exit zero requires a ready bridge, zero pending commands, valid available ledger and at least the requested remaining entries; otherwise exit nonzero. JSON remains the original status response. This is a point-in-time check, not a reservation or guarantee of command success, and it cannot resolve an ambiguous prior action: inspect actual state before resuming. Ordinary `status` retains diagnostic exit semantics. No driver protocol or persisted state changes.

The isolated native HTTPS acceptance fixture exercises the actual CLI readiness gate before and after dual recreation: exact remaining capacity succeeds, a threshold one above remaining capacity fails, and authenticated status confirms neither consumes ledger entries. The status JSON must match across both requests while clients are quiesced. This does not reserve capacity or test production ingress.
