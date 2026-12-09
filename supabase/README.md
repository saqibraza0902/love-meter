# Supabase setup

1. Copy the project URL and publishable/anon key into a local `.env` using `.env.example` as the template.
2. Apply the migrations with `npx supabase db push` after linking the CLI to your project.
3. For a disposable test project, load the demo fixture in `seed.sql` after migrations. It creates four confirmed test accounts and sample shared data. These demo credentials and records must never be loaded into production.
4. Enable email/password authentication and configure email-confirmation redirects.
5. Create a one-time Polar product for Love Meter Pro. Keep its Polar product ID, an organization access token with checkout write access, and the webhook signing secret private.
6. Configure Supabase Function secrets. `POLAR_ENVIRONMENT` can be `sandbox` or `production`; `APP_RETURN_SCHEME` should match `lovemeter` in `app.json`.

   ```sh
   npx supabase secrets set POLAR_ACCESS_TOKEN="YOUR_POLAR_ACCESS_TOKEN" POLAR_PRODUCT_ID="YOUR_ONE_TIME_PRODUCT_ID" POLAR_WEBHOOK_SECRET="YOUR_POLAR_WEBHOOK_SECRET" POLAR_ENVIRONMENT="sandbox" APP_RETURN_SCHEME="lovemeter" AI_CHAT_COMPLETIONS_URL="https://YOUR_PROVIDER/v1/chat/completions" AI_PROVIDER_API_KEY="YOUR_SERVER_SIDE_KEY" AI_PROVIDER_MODEL="YOUR_MODEL"
   ```

   Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Never put the Polar access token, webhook secret, AI key, or service-role key in the mobile `.env` file.
7. In Polar, create a raw-format webhook using API version `2026-10`, pointing to `https://YOUR_PROJECT_ID.supabase.co/functions/v1/polar-webhook`. Subscribe to `order.paid` and `order.refunded`; keep the signing secret in `POLAR_WEBHOOK_SECRET`. The webhook verifies Polar signatures and grants/revokes the account entitlement from server-side order events.
8. Deploy the Edge Functions:

   ```sh
   npx supabase functions deploy polar-checkout
   npx supabase functions deploy polar-webhook --no-verify-jwt
   npx supabase functions deploy polar-return --no-verify-jwt
   npx supabase functions deploy relationship-coach
   npx supabase functions deploy revenuecat-webhook --no-verify-jwt
   ```

9. Build and install the native iOS/Android app to verify the configured return scheme and checkout handoff.

The `entitlements` table retains subscription IDs and billing-period fields for future recurring plans. The current Polar checkout uses a one-time product and stores its order ID. Existing RevenueCat webhook support remains available for legacy store subscriptions. All app features are available without a paid entitlement.

The AI relationship guide requires an active couple and both partners' consent. Each request sends the couple's bios, the user's question, and up to 30 recent shared messages to the configured AI provider; prompts and answers are not stored by the app.

## Existing Firebase data

This migration creates the new schema; it does not copy production Firebase records or Firebase Auth accounts. Before switching real users, export Firestore collections and Storage objects, map old Firebase UIDs to new Supabase Auth UUIDs, transform embedded message/memory/quiz arrays into rows, and validate counts and ownership. Firebase password hashes cannot simply be copied into Supabase Auth through this app; plan an account relinking or password reset flow. Keep the existing Firebase project available until the export and cutover are verified.

## Shared everyday tools

Migrations `202610310001_shared_life_tools.sql` and the later cycle tracker migrations add the couple-only shared-space screen, timezone clocks, calendar, goals, notes, shared watch/playlist links, sketchboard, and optional period tracking. Period logs are private by default and row-level security enforces each person's sharing preference. The notes/checklists are ordinary shared text and are not end-to-end encrypted. The watch/listen section opens links; it does not synchronize playback.

Migration `202611020001_daily_snap_streak.sql` adds 24-hour couple-only photo snaps and date-only streak history. Deploy `expire-daily-snaps` and schedule it every 15 minutes with an Authorization Bearer service-role header. The app also invokes cleanup when Everyday Together opens and when an on-screen snap expires.
