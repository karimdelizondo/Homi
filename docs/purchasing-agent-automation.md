# Purchasing Agent automation setup

This feature is prepared for Supabase Cron (`pg_cron` + `pg_net`). It does not
run automatically when the app starts. The API endpoints accept only the
`x-cron-secret` header and use a server-only Supabase service key.
Cron run rows are service-role-only; the admin-checked status endpoint returns
only job name, timestamps, and outcome—not cross-household counts or errors.

## Activation prerequisites

1. Review and manually apply `supabase/migrations/018_purchasing_agent_automation.sql`
   in the intended Homi Supabase project. It adds timezone metadata, RLS-protected
   draft suggestions and run history, audit actions, and cron-only database
   functions. It does not create orders or change inventory.
2. Add `CRON_SECRET` to Replit Secrets. Use the same strong random value for
   Homi's server and a Supabase Vault secret named `homi_cron_secret`.
   Use a dedicated, rotatable value; never reuse the Supabase service key.
3. Create a Supabase Vault secret named `homi_cron_url` containing the published
   HTTPS app base URL, without a trailing slash.
4. Publish the API service before scheduling calls. A development preview is
   private and is not a stable endpoint for Supabase Cron.
5. Enable `pg_cron` and `pg_net` in Supabase if they are not already enabled.
   Keep the cron schedule SQL in Supabase; do not put secrets in this repository.
   Supabase notes that `pg_net` queues request headers while a request is
   waiting to be sent, so keep database access restricted and rotate this
   dedicated cron secret if exposure is suspected. See [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart)
   and [Vault-backed scheduling](https://supabase.com/docs/guides/functions/schedule-functions).

At code preparation time, this Replit project has no active production
deployment, so there is no production URL to put into Vault and no live cron
schedule should be created yet.

## Supabase schedule SQL

After publication, the Vault secrets exist, and the manual migration has been
approved and applied, run this SQL in the same Supabase project. It stores no
secret values in the SQL:

```sql
select cron.schedule(
  'homi-low-stock-scan',
  '0 * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name='homi_cron_url')
        || '/api/internal/cron/low-stock-scan',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='homi_cron_secret')
      ),
      body := '{}'::jsonb
    );
  $job$
);

select cron.schedule(
  'homi-expire-stale',
  '*/30 * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name='homi_cron_url')
        || '/api/internal/cron/expire-stale',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='homi_cron_secret')
      ),
      body := '{}'::jsonb
    );
  $job$
);

select cron.schedule(
  'homi-monthly-rollover',
  '5 0 1 * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name='homi_cron_url')
        || '/api/internal/cron/monthly-rollover',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='homi_cron_secret')
      ),
      body := '{}'::jsonb
    );
  $job$
);
```

## Manual endpoint checks

Run these from a terminal after the app is published and `CRON_SECRET` is stored
in Replit Secrets. Replace the URL placeholder with the verified production URL;
enter the secret locally without saving it in shell history if possible.

```sh
curl -i -X POST 'https://YOUR-PRODUCTION-URL/api/internal/cron/low-stock-scan' \
  -H 'x-cron-secret: YOUR_CRON_SECRET' -H 'Content-Type: application/json' -d '{}'

curl -i -X POST 'https://YOUR-PRODUCTION-URL/api/internal/cron/expire-stale' \
  -H 'x-cron-secret: YOUR_CRON_SECRET' -H 'Content-Type: application/json' -d '{}'

curl -i -X POST 'https://YOUR-PRODUCTION-URL/api/internal/cron/monthly-rollover' \
  -H 'x-cron-secret: YOUR_CRON_SECRET' -H 'Content-Type: application/json' -d '{}'
```

Each accepted request returns `202` and a run ID. A missing or incorrect secret
returns `401` without starting database work. Low-stock scans run hourly but
only process a household when its local time is 08:00 (default
`America/Edmonton`). Monthly spending refresh runs at 00:05 UTC on the first
day of the month to match Homi's existing monthly-limit calculations. Existing
household inventory and order history are retained.
