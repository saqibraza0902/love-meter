# Supabase setup

1. Copy the project URL and publishable/anon key into a local `.env` using `.env.example` as the template.
2. Apply the migrations with `npx supabase db push` after linking the CLI to your project.
3. For a disposable test project, load the demo fixture in `seed.sql` after migrations. It creates four confirmed test accounts and sample shared data. These demo credentials and records must never be loaded into production.
4. Enable email/password authentication and configure email-confirmation redirects.
5. In the Polar **sandbox** dashboard, create four fixed-price products. Product IDs and products are separate from production. Set EUR prices exactly as shown: **Founder Solo** one-time €4.00; **Founder Couple** one-time €8.00; **Monthly Solo** recurring €2.50 every month; **Monthly Couple** recurring €5.00 every month. The app reserves the first 200 covered people as founder seats; a couple checkout reserves two. After founder seats are sold out, the checkout automatically uses the monthly product. Use test cards in sandbox; no real money moves. See Polar's [sandbox guide](https://polar.sh/docs/integrate/sandbox).
6. Configure Supabase Function secrets with the **sandbox** IDs and credentials. Keep the existing `POLAR_PRODUCT_ID` pointed at the previous one-time product while old orders/refunds may still arrive. Production has separate product IDs and requires `POLAR_LIVE_PAYMENTS_ENABLED=true` before checkout is enabled.

   ```sh
   npx supabase secrets set POLAR_ACCESS_TOKEN="YOUR_SANDBOX_POLAR_ACCESS_TOKEN" POLAR_WEBHOOK_SECRET="YOUR_SANDBOX_POLAR_WEBHOOK_SECRET" POLAR_FOUNDER_SINGLE_PRODUCT_ID="YOUR_SANDBOX_FOUNDER_SOLO_ID" POLAR_FOUNDER_COUPLE_PRODUCT_ID="YOUR_SANDBOX_FOUNDER_COUPLE_ID" POLAR_MONTHLY_SINGLE_PRODUCT_ID="YOUR_SANDBOX_MONTHLY_SOLO_ID" POLAR_MONTHLY_COUPLE_PRODUCT_ID="YOUR_SANDBOX_MONTHLY_COUPLE_ID" POLAR_PRODUCT_ID="YOUR_OLD_SANDBOX_ONE_TIME_PRODUCT_ID" POLAR_ENVIRONMENT="sandbox" APP_RETURN_SCHEME="lovemeter"
   ```

   Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. The Polar access token needs product-read, checkout-read, checkout-write, and customer-session-write access. Checkout-read lets the function reopen an unfinished checkout when the customer retries the same selection. Never put the Polar access token, webhook secret, AI key, or service-role key in the mobile `.env` file.
7. Configure the relationship coach's provider credentials as Edge Function secrets. A no-cost option for development is Groq's Free Plan with its OpenAI-compatible API. Create a Groq API key and configure the currently listed free model `openai/gpt-oss-20b`:

   ```sh
   npx supabase secrets set AI_CHAT_COMPLETIONS_URL="https://api.groq.com/openai/v1/chat/completions" AI_PROVIDER_API_KEY="YOUR_GROQ_API_KEY" AI_PROVIDER_MODEL="openai/gpt-oss-20b"
   ```

   Groq's Free Plan has request and token limits; confirm the current limits in its [rate limit documentation](https://console.groq.com/docs/rate-limits). The coach runs only when both partners are paired and have opted in to the expanded relationship context. It sends both bios, recent couple messages, a limited set of shared memories/plans/goals/links, played quiz names, and up to eight recent messages from the current private AI chat. Older AI chat messages remain saved and visible to the owner, but are not included in the model's context window. The AI chat itself is saved in Supabase under the individual user's account; the partner cannot read it. Keep the provider key in Supabase secrets; it is not an app `.env` value. New secrets take effect without redeploying functions. Review Groq's [data controls](https://console.groq.com/docs/your-data) before sending relationship content; provider retention settings and policies apply.
8. In the **Polar sandbox** dashboard, create a raw-format webhook using API version `2026-10`, pointing to `https://YOUR_PROJECT_ID.supabase.co/functions/v1/polar-webhook`. Subscribe to `order.paid`, `order.refunded`, `checkout.expired`, `subscription.updated`, `subscription.active`, `subscription.canceled`, `subscription.uncanceled`, `subscription.past_due`, and `subscription.revoked`. Keep the sandbox signing secret in `POLAR_WEBHOOK_SECRET`. Repeat with separate live products, access token, and webhook secret before launch.
9. Deploy the Edge Functions:

   ```sh
   npx supabase functions deploy polar-checkout
   npx supabase functions deploy polar-customer-portal
   npx supabase functions deploy polar-webhook --no-verify-jwt
   npx supabase functions deploy polar-return --no-verify-jwt
   npx supabase functions deploy relationship-coach
   ```

10. Build and install the updated iOS/Android app. Test founder-seat reservations, one-person/two-person checkouts, subscription cancellation in Polar's customer portal, refunds, and access changes with sandbox products before enabling live checkout.

The `entitlements` table stores lifetime and subscription access per covered person. Existing RevenueCat webhook support remains available for legacy store entitlements. The Relationship Guide, period tracker, built-in quizzes, and image quizzes require an active entitlement; other features remain free.

The AI relationship guide requires an active couple and both partners' consent to the expanded relationship context. Each person's saved AI conversations are private to that account, can be deleted by that account, and allow up to 50 user messages. The AI receives recent chat history plus a limited sample of shared couple activity for each answer. Apply the migration before deploying `relationship-coach` and using the updated mobile app.

## Existing Firebase data

This migration creates the new schema; it does not copy production Firebase records or Firebase Auth accounts. Before switching real users, export Firestore collections and Storage objects, map old Firebase UIDs to new Supabase Auth UUIDs, transform embedded message/memory/quiz arrays into rows, and validate counts and ownership. Firebase password hashes cannot simply be copied into Supabase Auth through this app; plan an account relinking or password reset flow. Keep the existing Firebase project available until the export and cutover are verified.

## Shared everyday tools

Migrations `202610310001_shared_life_tools.sql` and the later cycle tracker migrations add the couple-only shared-space screen, timezone clocks, calendar, goals, notes, shared watch/playlist links, sketchboard, and optional period tracking. Period logs are private by default and row-level security enforces each person's sharing preference. The notes/checklists are ordinary shared text and are not end-to-end encrypted. The watch/listen section opens links; it does not synchronize playback.

Migration `202611020001_daily_snap_streak.sql` adds 24-hour couple-only photo snaps and date-only streak history. Deploy `expire-daily-snaps` and schedule it every 15 minutes with an Authorization Bearer service-role header. The app also invokes cleanup when Everyday Together opens and when an on-screen snap expires.
