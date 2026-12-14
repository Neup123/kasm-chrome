# Isolated Firefox Release acceptance
Dedicated Coolify project Kasm Release Acceptance, environment acceptance,
application UUID ykaquddwjrtu8of2qm0cafzq. Never uses a production profile,
network, route, or credential. No automatic Coolify deployment is configured.

- Compose: /docker-compose.release-acceptance.yml
- Only the gateway is routed, on its internal port 80 (8081 is retained for internal probes).
  External HTTPS uses the existing server listener on port 1004, not port 443.
  Browser: https://kasm-release-acceptance-012.chgr.duckdns.org:1004/.
  Driver: https://kasm-release-acceptance-012.chgr.duckdns.org:1004/agent-driver/v1.
  The exact API base is an authenticated status alias; unauthenticated calls must return 401, not 404.
- Coolify generates distinct SERVICE_PASSWORD_ACCEPTANCEVNC and
  SERVICE_HEX_64_ACCEPTANCEAPI credentials. Do not print, retrieve into chat,
  or reuse these values. The init service creates a separate random WS token
  and stores it in the application-scoped managed volume. Driver API key and
  gateway Basic-auth password hash are stored in separate scoped volumes.
- Browser root: KasmVNC user kasm_user and the generated VNC password from
  Coolify Environment Variables. Gateway also requires Basic authentication.
- Driver API: /agent-driver/v1/status and /commands, X-API-Key from the
  generated API credential. Never expose port 8080, /ws or internal fixtures.
- Persistent acceptance-profile volume is new; no cookie import.
- Bootstrap checks unauthenticated access is rejected, then creates exactly one
  named acceptance container and one fresh tab if it has no tabs. Never touches
  an existing tab. CI mode uses an internal fixture; runtime uses chatgpt.com.
- An owner must sign in manually to a dedicated test account (no credential
  automation or copied sessions). Only a harmless test connector may be used.
  Record exact pending approval text; authorize full conversation only after
  explicit test authorization. Test setEffort High with before/after label
  evidence. Actual ChatGPT acceptance cannot be inferred from bootstrap.

Gateway configuration and bootstrap script are copied into their own images, not mounted from the host. This avoids Coolify/WSL Docker Desktop file-bind type mismatches. Only application-scoped named volumes remain.

## Repository validation and expected release version

The existing `npm run check:compose` command now checks both production
and isolated source topology, and runs isolated source regression tests.
No runtime Compose rendering, network connection or credential retrieval
is involved. The isolated check covers declared service inventory, named
mounts and modes, network membership, host-port exclusion, direct-routing
labels, selected privilege/startup constraints and bootstrap build inputs.
It does not prove Docker execution, live resource identity, proxy/TLS
behavior, secret injection or Firefox installation. The existing disposable
rendered topology and signed smoke remain separate evidence.

The bootstrap image copies the reviewed extension manifest at build time.
Both ready-status and authenticated base checks compare against its
version, not a hardcoded release or a peer-supplied expectation. The
existing Firefox image verifier still requires a source-matching signed
package; manifest-derived readiness is not signature verification.
Rebuild both images from the same reviewed signed source when a future
deployment is separately authorized. No new environment setting or
credential is required. Existing tabs remain untouched by the bootstrap.
No signing, live acceptance or deployment is authorized by this change.

## Additional mode and screenshot acceptance

After a source-matching signed candidate is installed and the approved
isolated driver is ready, use the actual dedicated test account and a fresh
idle ChatGPT tab with both supported modes available. Require getMode readback,
setMode Chat -> Work -> Chat and independent UI selected-state evidence; if
the account lacks Work or the DOM contract is different, record the exact
blocker rather than guessing. Do not submit a task or select Pro. Retain the
existing effort and approval criteria unchanged.

For screenshots, after approved installation of the required all_urls
permission, issue the explicit-tab command with no local user gesture.
Verify a native JPEG response and decoded nonempty recognizable pixels
corresponding to the intended viewport, including an inactive loaded tab.
Compare against an independent visual check and verify activation is unchanged.
Repeat after restart without a new grant. Exercise wrong-container,
outside-origin, same-URL reload during capture, target removal and oversized
reply rejection. Other-tab switching must not retarget explicit capture.
Do not store private page pixels or credentials in Git; use a sanitized
synthetic fixture for durable image evidence. The existing disposable ESR
smoke reads both target activation flags, requires at least one inactive
fixture tab, and checks actual native
JPEGs and unchanged activation before and after each isolated driver/browser
restart, and uploads only the six synthetic fixture images for independent
visual inspection. The internal-only network and synthetic test profile are
separate from any real ChatGPT account. No runtime image logging or storage
is added. These checks are not signed deployment or authenticated ChatGPT
acceptance. AMO and live driver gates remain separate.

## Driver ledger prerequisite

The driver requires an initialized project-scoped private ledger before first
startup; see [Deployment](DEPLOYMENT.md#one-time-ledger-provisioning-new-acceptance-stream-only).
Do not reuse the production ledger or browser profile. This is separate from
any Release signature or authenticated ChatGPT acceptance gate.
