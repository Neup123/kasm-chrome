# Production and isolated Compose validation coverage

Repository-only follow-up to [build wiring #23](https://github.com/Neup123/kasm-chrome/pull/23)
and [signed fixture traceability #34](https://github.com/Neup123/kasm-chrome/pull/34).
The distinct gap is which deployment-source checks actually cover which
Compose topology. A generic green Compose source check must not be used
as evidence that the isolated acceptance configuration was rendered or run.
No existing file is replaced.

## Immutable source comparison

Fetched the following files from signed integration fc1c636410f2bf1b7973ff7d612c77759ed3698b and final
unsigned candidate fe7ea04ffcac34540157bbe2d4dcd91b5a276b2d. The ten full Git blob comparisons match.

| Path | Git blob |
| --- | --- |
| docker-compose.yml | 36142f136c0666af89fde518f00964d82cf6737e |
| docker-compose.release-acceptance.yml | ce6921f831ee74c5cc20b92e1c504e2341f6ee28 |
| scripts/check-compose.py | af050c5f6c7835d93f274c7daa161b5032a4df3e |
| firefox/Dockerfile | f839e4031c78ca1addeeddf1f7435a08c0babc61 |
| driver/Dockerfile | 5949d611f2778e0d8b3a7ac9361240cc293f16eb |
| firefox/acceptance-gateway.conf | c37aa2d5b1c83182c66a418e3c2efb766e64fa27 |
| firefox/Dockerfile.acceptance-gateway | 68a68e20695956174e0f5875eaeacbc690d0d2be |
| scripts/Dockerfile.acceptance-bootstrap | 068d7a6fe27ed7a4c7572210c7f06da30228d162 |
| scripts/acceptance-bootstrap.js | efea37b1f539cca07759ae72d645fc3766c3b977 |
| docs/RELEASE-ACCEPTANCE.md | f3f93bca8cd60f4a476fc470189647d422b84e42 |

This equality does not imply that the changed candidate extension can
pass the signed-image build gate with the retained package.

## Distinct source contracts

[Production Compose](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/docker-compose.yml)
and [isolated Compose](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/docker-compose.release-acceptance.yml)
have different resource and routing contracts.

| Area | Production source | Isolated acceptance source |
| --- | --- | --- |
| Services | Firefox and driver | Init, Firefox, driver, gateway, bootstrap |
| Host ports | Browser 6901 published; driver not published | None declared |
| Profile | Existing external volume at /home/kasm-user | Project-scoped acceptance-profile at same path |
| Networks | Existing external network | Private internal, browser egress, gateway front |
| Routing | Separate Traefik browser and API routers | Gateway only; other services explicitly disable Traefik |
| Browser authentication | Existing middleware chain and HTTPS backend transport | Gateway Basic auth plus KasmVNC login |
| API authentication | Driver API key | Driver API key, passed through gateway API location |
| Configuration mounts | Native environment-backed secret declarations | Application-scoped init-produced volumes; read-only consumer mounts |
| Startup | Inherited Firefox and driver startup | Same browser/driver recipes; separate init and bootstrap |

These are declarations, not inspected Docker resources. Neither a source
volume name nor a Compose project-scoped volume declaration proves the
actual mounted resource identity. The isolated documentation names
external HTTPS port 1004; that listener is not declared or verified by
the internal gateway's listen directives.

## Scope of existing source checker

The actual [check-compose.py](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/scripts/check-compose.py)
loads root/docker-compose.yml, not docker-compose.release-acceptance.yml.
Its validate(root) requires exactly the two production services and
checks published browser port, existing external profile/network names,
native secret declarations and UID/mode shapes, driver user/capabilities,
selected proxy labels and TLS routing, startup inheritance, signed-artifact
policy and Dockerfile markers. Its optional runtime flag checks nonsecret
environment parameter shapes, not live resource identity. It does not
render Docker Compose or inspect the isolated init, gateway or bootstrap.

Retrieved both historical validation logs:
[140531948357](https://github.com/Neup123/kasm-chrome/actions/runs/46006819676/job/140531948357)
and [140808996419](https://github.com/Neup123/kasm-chrome/actions/runs/46090173037/job/140808996419).
Both explicitly invoke python3 scripts/check-compose.py without the runtime
flag and report PASS: deployment source controls. Both print the exclusion
of Docker execution, live proxy/volume identity, signature trust, Firefox
first boot, ChatGPT and rollback. These two receipts are production-source
checks only. They are not isolated-stack runtime evidence and do not
establish actual secret-file ownership or mode. No new checker execution
is claimed.

## Isolated rendered topology and bootstrap receipts

Retrieved [signed integration job 140411752357](https://github.com/Neup123/kasm-chrome/actions/runs/45971188640/job/140411752357).
The job checked out fc1c636410f2bf1b7973ff7d612c77759ed3698b. Its logged CI script runs Compose config
validation, renders JSON locally on the runner, and asserts the following
before printing the actual PASS marker at 09:09:11 UTC (2026-11-27):

- Exactly five expected services, no declared host port bindings, no bind
  mounts, no external volumes/networks.
- Internal private network; driver and bootstrap only on that network;
  init network mode none; Firefox private plus egress; gateway private
  plus front.
- Gateway exposed ports 80 and 8081; Firefox uses firefox/Dockerfile;
  acceptance-profile mounted at /home/kasm-user.

The script then builds and starts the disposable stack, waits for bootstrap
and requires exit 0. Actual log output at 09:09:20 UTC records
gateway rejection of unauthenticated access, authenticated 0.1.3 bridge
ready and fresh acceptance tab with fixture=true. The job's cleanup is
scoped to the disposable CI project; it is not an authorized deployed
cleanup procedure.

The [gateway configuration](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/firefox/acceptance-gateway.conf)
declares listen 80/8081, exact API-base alias to status and API prefix
forwarding, separate Basic-auth browser root, HTTPS upstream Firefox
with verification disabled for its local self-signed certificate.
This configuration is not proof of external TLS or complete endpoint
isolation. The [bootstrap](https://github.com/Neup123/kasm-chrome/blob/fc1c636410f2bf1b7973ff7d612c77759ed3698b/scripts/acceptance-bootstrap.js)
uses internal gateway port 8081 and hardcodes the expected version 0.1.3.
It polls for ready and that version; asserts 401 for unauthenticated
status, API base and root; checks authenticated base version; ensures
the named acceptance container and lists its tabs. If no tabs exist it
creates one; otherwise it logs that existing tabs were not touched.
The CI fixture flag selects the internal fixture URL. Only the fresh-tab
branch is evidenced by the reviewed log. No authenticated browser-root
success, external port 1004, internal port 80 request, existing-tab branch
execution or comprehensive route-negative matrix is established by this
receipt. The expected version hardcoding must be reconciled before a
future 0.1.4 acceptance claim; no source fix is included here.

The original rendered topology checks do not assert every field in the
isolated Compose declaration (for example exact consumer volume modes,
every routing label or every init branch). The generic production checker
does not fill that isolated coverage gap. The reviewed source and original
CI receipts establish a bounded topology/bootstrap result for signed 0.1.3,
not recurring isolated validation on every candidate. A future isolated
source checker or expanded tests would be distinct implementation work,
not a reason to duplicate the current evidence or execute live checks.

## Deployed acceptance boundary

All eight original criteria from [verification matrix #12](https://github.com/Neup123/kasm-chrome/blob/02931d06976af28ba6ec832f90e3f71949d1b203/docs/VERIFICATION.md)
remain NOT RUN (not FAIL).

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

Disposition: PASS for the bounded source-scope and historical receipt
reconciliation; ten matching blobs, two production-source PASS receipts,
one isolated rendered topology/bootstrap PASS receipt. Full isolated
validation coverage is not established, and the unchanged bootstrap's
expected version remains 0.1.3. All eight deployed criteria remain NOT RUN.
No runtime configuration was rendered anew, no environment values were
read, no new tests or workflow dispatch, signing, live access, deployment,
restart, rollback or merge was performed. The authenticated and signing
gates remain closed. Only this new Markdown evidence document is added.
