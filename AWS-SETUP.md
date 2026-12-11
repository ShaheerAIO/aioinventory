# AIO Inventory on AWS

The `aws` branch runs the app on AWS instead of Vercel + Firebase. Both stay live
side by side until the AWS copy is trusted; then Firebase and Vercel are retired.

## What runs where

| Piece | AWS (us-west-2, account 962100273472) |
|---|---|
| Web app + data API + the former Cloud Functions | One container (`Dockerfile`, `server/`) as ECS service `aio-inventory` in cluster `aio-internal` (Fargate) |
| HTTPS | Shared load balancer `aio-internal-alb`, host rule `inventory.internal.dev.aioapp.com`, existing `*.internal.dev.aioapp.com` certificate |
| Database | RDS Postgres `aio-inventory-db` (`server/schema.sql`) |
| Uploaded documents | Postgres table `documents`, served at `/files/<token>/<name>` |
| Sign-in | Amazon Cognito user pool, Microsoft Entra (AIO tenant) as its identity provider |
| Secrets | Secrets Manager `aio-inventory/*`, injected into the container as environment variables |
| Nightly HubSpot sync | A timer inside the container (`HUBSPOT_SYNC_ENABLED=1`, only after cutover) |
| Live updates | Postgres `LISTEN/NOTIFY` → Server-Sent Events (`/api/events`), so changes show instantly |

The server runs `functions/index.js` unchanged through `server/functions-shim.js`, so
Firebase and AWS share one copy of that code while both are live.

## Asks for the AIO tech team

1. **DNS:** a record `inventory.internal.dev.aioapp.com` → `aio-internal-alb`
   (same as the other `*.internal.dev.aioapp.com` services).
2. **Cognito user pool** for the inventory app (a new pool, not the dashboard's):
   - Identity provider: OIDC, name `AIOEntra`, issuer
     `https://login.microsoftonline.com/e951f5b3-da6a-4b3d-9f40-993a88995573/v2.0`,
     scopes `openid email profile`, attribute mapping `email → email`, `name → name`.
     Client id/secret come from the Entra app registration (below).
   - **Self sign-up off.** The only non-Entra user is the break-glass admin, created by hand.
   - A managed login (hosted UI) domain.
   - App client: **public, no client secret**, authorization code grant with PKCE, scopes
     `openid email profile`, identity providers `AIOEntra` + `Cognito user pool` (break-glass).
     Callback and sign-out URLs: `https://inventory.internal.dev.aioapp.com/` and `http://localhost:8090/`.
   - Send back: user pool id, app client id, the hosted UI domain.
3. Only if the first deploy shows it's needed: the task execution role
   `aio-internal-20231206130627790900000001` must be able to read secrets `aio-inventory/*`.

## Entra app registration

In the existing app registration (see `ENTRA-SETUP.md`), add a **Web** redirect URI
`https://<cognito-domain>/oauth2/idpresponse` and create a client secret for Cognito to use.

## Deploying

```bash
# 1. Image → ECR
aws ecr create-repository --repository-name aio-inventory            # once
docker build --platform linux/amd64 -t aio-inventory .
docker tag aio-inventory 962100273472.dkr.ecr.us-west-2.amazonaws.com/aio-inventory:<git sha>
docker push 962100273472.dkr.ecr.us-west-2.amazonaws.com/aio-inventory:<git sha>
# 2. Register a task definition revision pointing at that tag; update the service
```

The service's environment: `DATABASE_URL`, `APP_ENV` (`preview` during the parallel
run, `production` after cutover), `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`,
`COGNITO_DOMAIN`, `COGNITO_IDP_NAME=AIOEntra`, `BREAKGLASS_USERNAME`, and the
functions' secrets `HUBSPOT_TOKEN`, `MANUAL_TRIGGER_KEY`, `METRICS_KEY`,
`ANTHROPIC_API_KEY`, `AIO_DASHBOARD_USERNAME`, `AIO_DASHBOARD_PASSWORD`, `UNIFI_API_KEY`.

## Copying the data from Firebase

```bash
DATABASE_URL=postgres://… node server/scripts/import-firebase.js --project aio-inventory-b9b29 --replace
```

Reads Firebase only (Google Application Default Credentials). Copies inventory data,
users, the activity log and every uploaded file, then checks that the same stock
figures come out of both. Re-run it as often as needed during the parallel run;
`--replace` wipes the Postgres copy first.

People sign in to AWS with a new Cognito identity; the server joins it to their
Firebase-era profile by email on first sign-in, keeping role and permissions.

## Cutover

1. Announce a short freeze on the Vercel app; run the import with `--replace` one last time.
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
