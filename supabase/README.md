# Supabase setup

1. Copy the project URL and publishable/anon key into a local `.env` using `.env.example` as the template.
2. Apply the migrations with `npx supabase db push` after linking the CLI to your project.
3. For a disposable test project, load the demo fixture in `seed.sql` after migrations. It creates four confirmed test accounts and sample shared data. These demo credentials and records must never be loaded into production.
4. Enable email/password authentication and configure email-confirmation redirects.
5. For payment testing, open the separate Polar sandbox at [sandbox.polar.sh](https://sandbox.polar.sh), create a sandbox organization and one-time Pro product, and use that environment's access token, product ID, and webhook secret. Sandbox credentials and products are separate from production; sandbox checkout uses test cards and does not move real money. See Polar's [sandbox guide](https://polar.sh/docs/integrate/sandbox).
6. Configure the Supabase Function secrets with the **sandbox** credentials. `POLAR_ENVIRONMENT` defaults to `sandbox`; production checkout also requires the separate `POLAR_LIVE_PAYMENTS_ENABLED=true` secret. `APP_RETURN_SCHEME` should match `lovemeter` in `app.json`.

   ```sh
   npx supabase secrets set POLAR_ACCESS_TOKEN="YOUR_SANDBOX_POLAR_ACCESS_TOKEN" POLAR_PRODUCT_ID="YOUR_SANDBOX_ONE_TIME_PRODUCT_ID" POLAR_WEBHOOK_SECRET="YOUR_SANDBOX_POLAR_WEBHOOK_SECRET" POLAR_ENVIRONMENT="sandbox" APP_RETURN_SCHEME="lovemeter"
   ```

   Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Never put the Polar access token, webhook secret, AI key, or service-role key in the mobile `.env` file.
7. Configure the relationship coach's provider credentials as Edge Function secrets. A no-cost option for development is Groq's Free Plan with its OpenAI-compatible API. Create a Groq API key and configure the currently listed free model `openai/gpt-oss-20b`:

   ```sh
   npx supabase secrets set AI_CHAT_COMPLETIONS_URL="https://api.groq.com/openai/v1/chat/completions" AI_PROVIDER_API_KEY="YOUR_GROQ_API_KEY" AI_PROVIDER_MODEL="openai/gpt-oss-20b"
   ```

   Groq's Free Plan has request and token limits; confirm the current limits in its [rate limit documentation](https://console.groq.com/docs/rate-limits). The coach runs only when both partners are paired and have opted in to the expanded relationship context. It sends both bios, recent couple messages, a limited set of shared memories/plans/goals/links, played quiz names, and up to eight recent messages from the current private AI chat. Older AI chat messages remain saved and visible to the owner, but are not included in the model's context window. The AI chat itself is saved in Supabase under the individual user's account; the partner cannot read it. Keep the provider key in Supabase secrets; it is not an app `.env` value. New secrets take effect without redeploying functions. Review Groq's [data controls](https://console.groq.com/docs/your-data) before sending relationship content; provider retention settings and policies apply.
8. In the **Polar sandbox** dashboard, create a raw-format webhook using API version `2026-10`, pointing to `https://YOUR_PROJECT_ID.supabase.co/functions/v1/polar-webhook`. Subscribe to `order.paid` and `order.refunded`; keep the sandbox signing secret in `POLAR_WEBHOOK_SECRET`.
9. Deploy the Edge Functions:

   ```sh
   npx supabase functions deploy polar-checkout
   npx supabase functions deploy polar-webhook --no-verify-jwt
   npx supabase functions deploy polar-return --no-verify-jwt
   npx supabase functions deploy relationship-coach
   npx supabase functions deploy revenuecat-webhook --no-verify-jwt
   ```

10. Redeploy `polar-return`, then build and install a new native iOS/Android app so its `lovemeter` URL scheme is registered. Verify the configured return handoff in the Polar sandbox. For real payments later, replace the Polar secrets with production credentials, set `POLAR_ENVIRONMENT="production"`, and deliberately set `POLAR_LIVE_PAYMENTS_ENABLED="true"`.

The `entitlements` table retains subscription IDs and billing-period fields for future recurring plans. The current Polar checkout uses a one-time product and stores its order ID. Existing RevenueCat webhook support remains available for legacy store subscriptions. All app features are available without a paid entitlement.

The AI relationship guide requires an active couple and both partners' consent to the expanded relationship context. Each person's saved AI conversations are private to that account, can be deleted by that account, and allow up to 50 user messages. The AI receives recent chat history plus a limited sample of shared couple activity for each answer. Apply the migration before deploying `relationship-coach` and using the updated mobile app.

## Existing Firebase data

This migration creates the new schema; it does not copy production Firebase records or Firebase Auth accounts. Before switching real users, export Firestore collections and Storage objects, map old Firebase UIDs to new Supabase Auth UUIDs, transform embedded message/memory/quiz arrays into rows, and validate counts and ownership. Firebase password hashes cannot simply be copied into Supabase Auth through this app; plan an account relinking or password reset flow. Keep the existing Firebase project available until the export and cutover are verified.

## Shared everyday tools

Migrations `202610310001_shared_life_tools.sql` and the later cycle tracker migrations add the couple-only shared-space screen, timezone clocks, calendar, goals, notes, shared watch/playlist links, sketchboard, and optional period tracking. Period logs are private by default and row-level security enforces each person's sharing preference. The notes/checklists are ordinary shared text and are not end-to-end encrypted. The watch/listen section opens links; it does not synchronize playback.

Migration `202611020001_daily_snap_streak.sql` adds 24-hour couple-only photo snaps and date-only streak history. Deploy `expire-daily-snaps` and schedule it every 15 minutes with an Authorization Bearer service-role header. The app also invokes cleanup when Everyday Together opens and when an on-screen snap expires.
