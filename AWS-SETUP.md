# AIO Inventory on AWS

The `aws` branch runs the app on AWS instead of Vercel + Firebase. **Live in production
since 2026-12-21** (task definition `aio-inventory:6`, `APP_ENV=production`, nightly HubSpot
sync on). Firebase and Vercel are obsolete and being retired; the executive dashboard that read
`metrics` / `deployedByCompany` is retired too, so `METRICS_KEY` is left unset and both refuse.

## What runs where

| Piece | AWS (us-west-2, account 962100273472) |
|---|---|
| Web app + data API + the former Cloud Functions | One container (`Dockerfile`, `server/`) as ECS service `aio-inventory` in cluster `aio-internal` (Fargate) |
| HTTPS | Shared load balancer `aio-internal-alb`, host rule `inventory.internal.dev.aioapp.com`, existing `*.internal.dev.aioapp.com` certificate |
| Database | RDS Postgres 16 `aio-inventory-db` (db.t4g.micro, encrypted, data subnets, 7-day backups, deletion protection; `server/schema.sql`) |
| Uploaded documents | Postgres table `documents`, served at `/files/<token>/<name>` |
| Sign-in | Amazon Cognito user pool, Microsoft Entra (AIO tenant) as its identity provider |
| Secrets | Secrets Manager `aio-inventory/*` (`aio-inventory/db` = database login), injected into the container as environment variables |
| Nightly HubSpot sync | A timer inside the container (`HUBSPOT_SYNC_ENABLED=1`, only after cutover) |
| Live updates | Postgres `LISTEN/NOTIFY` → Server-Sent Events (`/api/events`), so changes show instantly |

The server runs `functions/index.js` unchanged through `server/functions-shim.js`, so
Firebase and AWS share one copy of that code while both are live.

## What exists (created 2026-12-14, all tagged `Project=aio-inventory`)

- Security groups `aio-inventory-svc` (sg-00b1464f8f22ddae1: 8080 from the ALB) and
  `aio-inventory-db` (sg-02cc73ce49e0f1f8a: 5432 from the app only)
- RDS `aio-inventory-db` + subnet group `aio-inventory` (data subnets);
  login in Secrets Manager `aio-inventory/db`. Storage uses the default AWS key; the
  RDS-managed password option needs KMS access, which this IAM user doesn't have.
- ECR `aio-inventory`; log group `/ecs/aio-inventory` (90 days)
- Target group `aio-inventory-tg` (health check `/healthz`); rule priority **300** on the
  `aio-internal-alb` HTTPS listener for host `inventory.internal.dev.aioapp.com`
- Task definition family `aio-inventory` (Fargate 0.25 vCPU / 512 MB, the cluster's
  shared execution role) and service `aio-inventory` in `aio-internal`, 1 task, private
  subnets, rollback on failed deploys
- DNS: alias A record `inventory.internal.dev.aioapp.com` → `aio-internal-alb` in the
  `internal.dev.aioapp.com` zone (Z10397461K1QYUJ8V2ZE8)
- Cognito pool `aio-inventory-preview` (`us-west-2_N7bdK72MG`, deletion protection on,
  admin-created users only), hosted UI domain `aio-inventory.auth.us-west-2.amazoncognito.com`,
  OIDC provider `AIOEntra`, public PKCE app client `aio-inventory-web`
  (`7o92cda3qh96d2obalr69h26iu`). Entra redirect URI:
  `https://aio-inventory.auth.us-west-2.amazoncognito.com/oauth2/idpresponse`
- Task definition `aio-inventory:5` (image `9a5aa1e`, 2026-12-21): `APP_ENV=production`,
  `HUBSPOT_SYNC_ENABLED=1`, adds `ANTHROPIC_API_KEY` and `MANUAL_TRIGGER_KEY`. Revision 4 (image `b68de54`): sign-in on (Cognito settings above,
  no `AUTH_MODE`). No break-glass account (`BREAKGLASS_USERNAME` unset) by choice: a locked-out
  account is fixed with a one-off ECS task running SQL against `users`.
- Secrets Manager `aio-inventory/functions` (JSON keys `HUBSPOT_TOKEN`, `UNIFI_API_KEY` copied
  from Firebase production's Secret Manager, and `MDM_API_KEY`, set 2026-12-17 for the MDM team's `/mdm/v1`;
  `ANTHROPIC_API_KEY` and a newly generated `MANUAL_TRIGGER_KEY` added 2026-12-21): HubSpot
  company search/docs, Forecast, Networking, PO import and the HubSpot syncs work;
  `AIO_DASHBOARD_USERNAME` / `AIO_DASHBOARD_PASSWORD` (the ops service account) added
  2026-12-21 in task definition `aio-inventory:6`, so Map Devices, churn and Buddy Access work.
  `METRICS_KEY` is unset on purpose (executive dashboard retired).
- Logging and alerts: the server writes one line per `/api`, `/fn`, `/mdm`, `/files` request
  (method, path without query string or file token, status, ms, user) to `/ecs/aio-inventory`.
  SNS topic `aio-inventory-alerts` (email) receives alarms `aio-inventory-down` (no healthy
  task for 3 min), `aio-inventory-5xx` (5+ server errors in 5 min) and
  `aio-inventory-function-failed` (a log line containing `failed`, via metric filter
  `function-failures`).
- Data: a one-time copy of Firebase production loaded 2026-12-17 (import-firebase.js into a
  local scratch DB → S3 → one-off ECS task; stock fingerprint matched). Not kept in sync.

The admin later gave IAM user `shaheer_hasnain` Cognito and Route 53 access, so the two
asks below were done from the CLI with the settings described.

## Dev site

**https://inventory-dev.internal.dev.aioapp.com**, live since 2026-12-24. A separate copy of the
app for testing the `dev` branch. Everything is tagged `Project=aio-inventory`, `Environment=dev`.

Flow: work on branch `dev`, deploy it to the dev site, test, then merge `dev` into `aws`
(production, kept clean) only when asked. Pushing a branch deploys nothing; deploys are manual.

### What exists

- ECS service and task definition family `aio-inventory-dev` in cluster `aio-internal`
- Images in the shared ECR repo `aio-inventory`, tagged `dev-<short sha>` (first: `dev-e04e6a5`)
- Log group `/ecs/aio-inventory-dev` (30 days), target group `aio-inventory-dev-tg`,
  listener rule priority **301**, its own DNS record
- Security groups `aio-inventory-dev-svc` and `aio-inventory-dev-db`; dev cannot reach the
  production database
- RDS `aio-inventory-dev-db` (db.t4g.micro, 1-day backups, no deletion protection); its own
  password is in secret `aio-inventory-dev/db`
- Data: a one-time point-in-time copy of production taken 2026-12-24, not kept in sync.
  **It holds real data.**

### Sign-in

No Cognito or Entra. `AUTH_MODE=password` with `APP_ENV=dev`: one super admin, whose username and
password are in secret `aio-inventory-dev/login` (`DEV_LOGIN_USERNAME`, `DEV_LOGIN_PASSWORD`,
16+ characters). The server refuses this mode when `APP_ENV=production`.

- Sessions last 12 hours. 10 failed attempts from one address in 15 minutes locks that address
  out for the rest of the window.
- The super admin's `users` row is written at server start, so restart the service after
  replacing the `users` table.
- To change the password: update the secret, then force a new deployment. That signs everyone out.
- Copy the password without showing it:

```bash
creds exec -- aws secretsmanager get-secret-value --secret-id aio-inventory-dev/login --query SecretString --output text | python3 -c 'import json,sys; print(json.load(sys.stdin)["password"], end="")' | pbcopy
```

### Outside services

- `HUBSPOT_TOKEN` and `ANTHROPIC_API_KEY` come from production's `aio-inventory/functions`, so
  Forecast, HubSpot search/docs and PO import work.
- **The HubSpot token is the live one. NEVER set `HUBSPOT_SYNC_ENABLED` or `MANUAL_TRIGGER_KEY`
  on dev**: the sync writes to the real HubSpot.
- The AIO dashboard login, `UNIFI_API_KEY` and `MDM_API_KEY` are left out on purpose, so Map
  Devices, churn, Buddy Access, Networking and `/mdm/v1` do not work there. **Never add the
  dashboard login**: it writes to the real dashboard.

### Deploying to dev

From a clean `dev` checkout (`git status`; the image is built from the working folder):

```bash
export AWS_REGION=us-west-2
REGISTRY=962100273472.dkr.ecr.us-west-2.amazonaws.com
IMAGE=$REGISTRY/aio-inventory:dev-$(git rev-parse --short HEAD)
aws ecr get-login-password | docker login --username AWS --password-stdin $REGISTRY
docker build --platform linux/amd64 -t $IMAGE .
docker push $IMAGE
# New revision: the current one with the new image
aws ecs describe-task-definition --task-definition aio-inventory-dev --query taskDefinition |
  jq --arg image "$IMAGE" '.containerDefinitions[0].image = $image
    | del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities, .registeredAt, .registeredBy)' > taskdef.json
aws ecs register-task-definition --cli-input-json file://taskdef.json \
  --tags key=Project,value=aio-inventory key=Environment,value=dev
aws ecs update-service --cluster aio-internal --service aio-inventory-dev --task-definition aio-inventory-dev
rm taskdef.json
```

## Asks for the AIO tech team

### 1. DNS record

`inventory.internal.dev.aioapp.com` → `aio-internal-alb`, the same as the other
`*.internal.dev.aioapp.com` services. The existing wildcard certificate already covers it.

### 2. Cognito user pool

A new pool for the inventory app, separate from the dashboard's, with sign-in through
Microsoft Entra:

- **Identity provider:** OIDC, named `AIOEntra`
  - Issuer: `https://login.microsoftonline.com/e951f5b3-da6a-4b3d-9f40-993a88995573/v2.0`
  - Scopes: `openid email profile`
  - Attribute mapping: `email → email`, `name → name`
  - Client ID and secret: provided by Shaheer (who manages the Entra app registration).
- **Self sign-up off.** The only other user is one break-glass admin account, created by hand.
- **A managed login (hosted UI) domain**
- **App client:** public (no client secret), authorization code grant with PKCE
  - Scopes: `openid email profile`
  - Identity providers: `AIOEntra` and Cognito user pool (for the break-glass account)
  - Callback and sign-out URLs: `https://inventory.internal.dev.aioapp.com/` and `http://localhost:8090/`
- **Send back:** the user pool ID, the app client ID and the hosted UI domain.

Alternative: give IAM user `shaheer_hasnain` Cognito access limited to pools named
`aio-inventory-*` (and Route 53 for the one record), and do both from this doc.

### Order of steps

1. The admin creates the pool, the `AIOEntra` identity provider and the app client.
2. With the pool ID, client ID and domain back, switch sign-in on: in a new revision of
   task definition `aio-inventory`, remove `AUTH_MODE=off` and set `COGNITO_USER_POOL_ID`,
   `COGNITO_CLIENT_ID`, `COGNITO_DOMAIN` (the domain without `https://`),
   `COGNITO_IDP_NAME=AIOEntra` and `BREAKGLASS_USERNAME`; then update the service.

## Deploying

```bash
# 1. Image → ECR
aws ecr create-repository --repository-name aio-inventory            # once
docker build --platform linux/amd64 -t aio-inventory .
docker tag aio-inventory 962100273472.dkr.ecr.us-west-2.amazonaws.com/aio-inventory:<git sha>
docker push 962100273472.dkr.ecr.us-west-2.amazonaws.com/aio-inventory:<git sha>
# 2. Register a task definition revision pointing at that tag; update the service
```

The service's environment: `PGHOST`, `PGDATABASE=inventory`, `PGUSER`, `PGPASSWORD`
(from `aio-inventory/db`), `DB_SSL_CA=/app/rds-ca.pem`, `APP_ENV` (`preview` until
cutover, then `production`), `AUTH_MODE=off` until the Cognito pool exists (nobody can
sign in), then `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`,
`COGNITO_DOMAIN`, `COGNITO_IDP_NAME=AIOEntra`, `BREAKGLASS_USERNAME`, and the
functions' secrets `HUBSPOT_TOKEN`, `MANUAL_TRIGGER_KEY`, `METRICS_KEY`,
`ANTHROPIC_API_KEY`, `AIO_DASHBOARD_USERNAME`, `AIO_DASHBOARD_PASSWORD`, `UNIFI_API_KEY`, and
`MDM_API_KEY` (read-only key for the MDM team; generate with `openssl rand -hex 32`).

## Copying the data from Firebase

```bash
DATABASE_URL=postgres://… node server/scripts/import-firebase.js --project aio-inventory-b9b29 --replace
```

Run once, at cutover. Reads Firebase only (Google Application Default Credentials).
Copies inventory data, users, the activity log and every uploaded file, then checks that
the same stock figures come out of both. `--replace` wipes the Postgres copy first. The
database is only reachable from inside the VPC, so run it from a one-off ECS task (same
image, command `node server/scripts/import-firebase.js …`) or through a tunnel.

People sign in to AWS with a new Cognito identity; the server joins it to their
Firebase-era profile by email on first sign-in, keeping role and permissions.

## Cutover

**Final copy: 2026-12-21 23:00 Pacific**, run by EventBridge Scheduler (`aio-inventory-final-import`,
role `aio-inventory-scheduler`) as task definition `aio-inventory-import:2`: the app image with
`import-firebase.js --project aio-inventory-b9b29 --replace`, reading Firebase with the Google
sign-in stored in Secrets Manager `aio-inventory/firebase-import`. Logs go to `/ecs/aio-inventory`
under `import/`; it ends with `Final Firebase import finished OK`, or logs `…failed`, which trips
`aio-inventory-function-failed`. Rehearsed the same day into a scratch database through the
scheduler (all checks matched, ~12 s). Schedule `aio-inventory-delete-import-credential` deletes
that secret at 01:00 (7-day recovery window). Anything entered on AWS before the copy is replaced;
people's AWS profiles rejoin their Firebase-era ones by email on their next sign-in, and a tab left
open across the copy gets 403s until reloaded. AWS is the system of record from 2026-12-22.

**Done:** the copy ran 2026-12-21 23:01 Pacific (2,793 movements, 36 users, 1,405 activity entries;
all checks matched). The credential was deleted at 01:00; the schedules, task definition
`aio-inventory-import` and role `aio-inventory-scheduler` were removed 2026-12-22.

The original plan:

1. Announce a short freeze on the Vercel app; run the import.
2. Set `APP_ENV=production` and `HUBSPOT_SYNC_ENABLED=1` on the service.
3. Point people at `https://inventory.internal.dev.aioapp.com`; redirect the Vercel URL there.
4. Repoint the executive dashboard's `metrics` / `deployedByCompany` calls to `/fn/metrics`, `/fn/deployedByCompany`.
5. After a quiet period: delete the Firebase scheduled function, then the projects and Vercel.

## Local development

```bash
docker run -d --name aio-inventory-pg -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=inventory -p 127.0.0.1:5433:5432 postgres:16
(cd server && npm install)
DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/inventory node server/scripts/import-firebase.js --project aio-inventory-stage
DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/inventory AUTH_MODE=dev APP_ENV=local PORT=8090 node server/index.js
```

Open http://localhost:8090 — `AUTH_MODE=dev` asks for an email instead of Microsoft
sign-in (refused when `NODE_ENV=production`, which the container sets).
Tests: `TEST_DATABASE_URL=postgres://…/inventory_test node test/aws-server.test.js`.
