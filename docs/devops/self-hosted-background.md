# Self-hosted background jobs

Corely stores background jobs in PostgreSQL and runs them in the existing API. For paid coaching, checkout expiry, signature deadlines, verification grace, and preparation and debrief messages have durable due times. The Booking hold remains the authority for the slot. Workers reload the current booking and payment before acting.

Cloud Tasks is optional. It can wake a Docker or on-premises Corely API over HTTPS when a job is due. An authenticated local scheduler can drain the same outbox inside a private network. The catch-up command below also works alongside Cloud Tasks and skips the API call when there is no eligible work.

## Configure Cloud Tasks for a self-hosted API

1. Enable the service and pre-create a queue in the operator's Google Cloud project. Choose a [supported Cloud Tasks location](https://docs.cloud.google.com/tasks/docs/locations). Start with low dispatch and concurrency limits appropriate for the API, database connections, and delivery providers.

   ```sh
   gcloud services enable cloudtasks.googleapis.com --project="<project-id>"
   gcloud tasks queues create "<queue-name>" --project="<project-id>" --location="<queue-location>" \
     --max-dispatches-per-second=2 --max-concurrent-dispatches=2
   ```

2. Give the API runtime Application Default Credentials. Prefer Workload Identity Federation and mount its credential configuration read-only, with `GOOGLE_APPLICATION_CREDENTIALS` pointing to the file **inside** the container. If federation is unavailable, use a securely mounted service account key and rotate it according to your credential policy. Grant the runtime `cloudtasks.tasks.create` and `cloudtasks.queues.get` on the intended queue. The provisioning operator creates the queue separately. [ADC outside Google Cloud](https://docs.cloud.google.com/docs/authentication/set-up-adc-on-premises) · [Cloud Tasks IAM](https://docs.cloud.google.com/tasks/docs/access-control)
3. Add these settings to the **API** container. Inject `WORKER_API_SERVICE_TOKEN` from your secret store. Use the same token for the API and the scheduler that calls it.

   ```dotenv
   OUTBOX_DISPATCH_DRIVER=cloudtasks
   GCP_PROJECT_ID=<project-id>
   GCP_LOCATION=<queue-location>
   CLOUD_TASKS_QUEUE_NAME=<queue-name>
   API_BASE_URL=https://api.example.com
   GOOGLE_APPLICATION_CREDENTIALS=/run/secrets/google-adc.json
   ```

   `GOOGLE_CLOUD_PROJECT` can supply the project in place of `GCP_PROJECT_ID`. `INTERNAL_API_URL` supplies the callback origin when `API_BASE_URL` is unset. `GCP_LOCATION` is the queue's location. Set `CLOUD_TASKS_INVOKER_SERVICE_ACCOUNT_EMAIL` only if your ingress validates Google OIDC. In that case, grant the enqueueing identity permission to act as the invoker service account, verify the expected audience at ingress, and continue forwarding Corely's `x-service-token` header. Existing deployments that set only `INTERNAL_WORKER_KEY` receive `x-worker-key` for Cloud Tasks delivery. [Authenticated HTTP targets](https://docs.cloud.google.com/tasks/docs/http-target-auth)

4. Route authenticated HTTPS POST requests to the existing API. Deadline wakeups use `/internal/background/outbox/drain`. Existing shared dispatches use `/internal/background/outbox/run`. The latter also runs legacy preparation and recurring jobs. Use a Cloud Tasks-reachable HTTPS origin and preserve the original callback path and authentication header. The API handles eligible work and returns; an idle API can scale down on hosts that support it. [HTTP target tasks](https://docs.cloud.google.com/tasks/docs/create-tasks)

5. Verify the queue and schedule a harmless request in a test environment, such as a future call to the outbox drain in an empty test workspace. Check the Cloud Tasks attempt and matching API request. Successful tasks disappear from the queue. During token rotation, account for existing delayed tasks created with the previous token. The database catch-up command can recover their due work after rotation. Cloud Tasks schedules at most 30 days ahead. The deadline dispatcher uses checkpoint wakeups for longer delays while the original due time stays in PostgreSQL. [Task listing](https://docs.cloud.google.com/sdk/gcloud/reference/tasks/list) · [Scheduling limits](https://docs.cloud.google.com/tasks/docs/quotas)

## Run with a local scheduler

Use this for private/Google-free hosting or as a recovery path alongside Cloud Tasks.

1. For a Google-free API install, set `OUTBOX_DISPATCH_DRIVER=disabled`. Configure `WORKER_API_SERVICE_TOKEN` on the API. Give the scheduler the matching token via `WORKER_API_SERVICE_TOKEN_FILE` or its environment.
2. On the scheduler host or a container with `psql` and `curl`, configure libpq connection variables such as `PGHOST`, `PGDATABASE`, `PGUSER`, and `PGPASSFILE` for the same database. Use a database login that can read `workflow."OutboxEvent"`, with permissions limited to the required schema and table. Set `CORELY_OUTBOX_DRAIN_ORIGIN` to an HTTPS API origin reachable from that scheduler, for example `https://corely-api.internal` behind a private reverse proxy. For certificates issued by an internal CA, set `CURL_CA_BUNDLE` to the trusted CA certificate.
3. Run [`scripts/run-due-outbox.sh`](../../scripts/run-due-outbox.sh) every minute as the primary scheduler, or start with every five minutes as a recovery check alongside Cloud Tasks. Supply settings via the scheduler's secret manager or a protected environment file.

   ```cron
   * * * * * /opt/corely/scripts/run-due-outbox.sh
   ```

   The script checks for due pending work and expired processing leases in a read-only database query. An empty result exits before contacting the API. Eligible work triggers one authenticated, bounded drain. Concurrent drains use the existing outbox claim locks to avoid processing the same row at the same time. Keep the existing shared schedule for recurring jobs and legacy records that predate the durable deadline events. This script drains durable outbox work; shared periodic runners have their own cadence.

4. In a disposable environment, verify an empty outbox leaves the API request count unchanged. Add a harmless due event and confirm one drain runs. Repeat for an expired processing lease and an unavailable API. Monitor errors and delayed work in Corely's outbox logs. For coaching, also monitor deadline processing lag and the age of the oldest overdue booking. Test Sign completion and release/refund behavior with sandbox providers before enabling paid coaching.

## Recover a released booking refund

At checkout expiry, the deadline worker closes the open Stripe Checkout session before cancelling the local hold. Keep the Stripe webhook active for payments already in flight. A late capture follows the existing release and refund workflow. [Stripe Checkout expiry](https://docs.stripe.com/api/checkout/sessions/expire)

Use the payment provider dashboard and Corely payment history to verify the payment and refund status. An authorized coach or administrator can send `POST /coaching-engagements/{engagementId}/refund` from the correct workspace with the captured `paymentId` and no `amountCents`. Corely audits the request and puts the full refund back on the existing Booking release queue. The worker checks the released booking again and reuses the provider's refund reference or idempotency key. Verify completion in payment history.

## Roll back with paid bookings in flight

Set `COACHING_PAID_BOOKING_ENABLED=false` and keep an API version that supports the existing Stripe and Sign webhooks and `/internal/background/outbox/drain`. Keep that version servicing the callbacks during the rollback window. Reconcile open Stripe checkouts, outstanding Sign requests, expired holds, and captured payments with pending refunds. Keep serving queued preparation and debrief callbacks for confirmed bookings. Check scheduled Cloud Tasks and PostgreSQL outbox work, including delayed rows, processing leases and failed deliveries. Retire the compatible API only after this work has completed or a compatible deployment has taken it over.

See the [background runtime guide](./background-runtime.md) for outbox retries, leases, and configuration.
