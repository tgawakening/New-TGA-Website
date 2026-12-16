# Deployment Guide

## Local vs production

- Local development uses `.env.local`.
- Local development can use the same managed DigitalOcean MySQL database as production.
- A local MySQL server is optional, not required.
- Production uses host-managed environment variables, not `.env.local`.
- For Vercel, set environment variables in the Vercel project dashboard.

## Using DigitalOcean for all environments

If you want to lighten your laptop and remove MySQL Server / MySQL Workbench:

- keep the app running locally with `npm run dev`
- set `DATABASE_URL` in `.env.local` to the DigitalOcean managed MySQL connection string
- keep SSL enabled with `sslcert=./certs/ca-certificate.crt&sslaccept=strict`
- run Prisma commands against that remote database when needed

After that, the project no longer depends on a MySQL installation on your laptop. Uninstalling MySQL Server or Workbench will not affect the app as long as `DATABASE_URL` still points to the DigitalOcean database.

## Required production environment variables

```env
NEXT_PUBLIC_APP_URL=https://your-domain.com
DATABASE_URL=mysql://USER:PASSWORD@YOUR-DB-HOST.db.ondigitalocean.com:25060/dbname?sslcert=./certs/ca-certificate.crt&sslaccept=strict
ADMIN_API_TOKEN=replace_with_long_random_admin_token

STRIPE_SECRET_KEY=sk_live_or_test_xxx
STRIPE_WEBHOOK_SECRET=whsec_xxx

PAYPAL_ENV=sandbox
PAYPAL_CLIENT_ID=paypal_client_id
PAYPAL_CLIENT_SECRET=paypal_client_secret

RESEND_API_KEY=re_xxx
EMAIL_FROM=Global Awakening <noreply@your-domain.com>
ADMIN_NOTIFICATION_EMAIL=admin@your-domain.com
```

## Prisma and database notes

- `postinstall` runs `prisma generate`, which is needed for Vercel builds.
- **Migrations apply automatically on every deploy.** `npm start` first runs the
  `prestart` script, `prisma migrate deploy`, which applies any pending migration in
  `prisma/migrations` before `next start` serves traffic. If a migration fails, the
  new server never starts, so the host keeps the previous deployment live.
  `prisma` is a production dependency so the CLI is still installed at run time
  (the host prunes devDependencies after the build).
- The host's run command must be `npm start` (or `npm run start`) for this to happen.
  Running `next start` directly skips it.
- Every migration must stay additive (new nullable columns, new tables, new indexes).
  It goes live with the next deploy, with nobody running it by hand.
- Managed DigitalOcean MySQL should use SSL in the Prisma connection URL.
- This repo includes the CA file at `certs/ca-certificate.crt`, and production `DATABASE_URL` should reference it with `sslcert=./certs/ca-certificate.crt&sslaccept=strict`.
- The same DigitalOcean connection string can also be used in `.env.local` for development.
- The repository includes Prisma migrations. For a fresh production database, use:

```bash
npx prisma migrate deploy
```

- If a database was previously created with `prisma db push`, do not run `migrate deploy` blindly against it. Either:
  - baseline that database first, or
  - use a fresh database/schema for production.

## Recommended production flow

1. Push this repository to GitHub.
2. Import the repository into Vercel.
3. Add all production environment variables in Vercel.
4. Ensure the production database is either:
   - a fresh schema for `prisma migrate deploy`, or
   - already synced and intentionally managed outside migration history.
5. Database migrations run on each deploy (`prestart`, above). To check a database's
   migration state from a trusted machine without changing it:

```bash
npx prisma migrate status
```

6. If you need seed data:

```bash
npm run prisma:seed
```

## Pre-deploy checks

Run locally before pushing:

```bash
npm run lint
npm run typecheck
npm run build
```

## Security notes

- Never commit `.env`, `.env.local`, private keys, or provider secrets.
- Keep `ADMIN_API_TOKEN` long and random.
- Keep Stripe and PayPal secrets only in host environment settings.
- The app already sets common security headers in `next.config.ts`.
