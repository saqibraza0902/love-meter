# Love Meter — Software Architecture

> **Status:** repository-derived documentation, reviewed 8 November 2026. Describes the code and migrations present in this repository; it does not establish that a hosted backend, store products, or scheduled jobs are deployed.

## 1. Product and system overview

Love Meter is a couple-focused mobile application. It supports individual accounts, pairing, shared communication and activities, everyday coordination, an opt-in AI relationship coach, and Polar Pro billing. The mobile client is React Native with TypeScript. Supabase provides authentication, PostgreSQL, row-level security (RLS), Realtime, Storage, and Edge Functions. Polar handles lifetime and monthly checkout and sends signed webhook events to Supabase.

```mermaid
flowchart LR
  U[Two partners] --> APP[iOS / Android app<br/>React Native + TypeScript]
  APP --> AUTH[Supabase Auth]
  APP --> DB[Supabase Postgres<br/>Data API + RLS]
  APP <--> RT[Supabase Realtime]
  APP --> ST[Supabase Storage<br/>private-media / public-content]
  APP --> PC[Polar checkout Edge Function]
  PC --> POLAR[Polar hosted checkout]
  POLAR --> WH[Polar signed webhook<br/>Supabase Edge Function]
  WH --> DB
  APP --> AI[relationship-coach<br/>Supabase Edge Function]
  AI --> LLM[OpenAI-compatible AI endpoint]
  APP --> EXP[expire-daily-snaps<br/>Edge Function]
  EXP --> ST
  EXP --> DB
```

## 2. Runtime and technology

| Concern | Implementation |
| --- | --- |
| Mobile UI | React 19, React Native 0.88, TypeScript |
| Navigation | React Navigation native stack; route compatibility adapter at `navigation/router-compat.ts` |
| Local application state | Redux Toolkit, React Redux, `redux-persist`; the `user` slice is persisted in AsyncStorage |
| Authentication and backend client | `@supabase/supabase-js`; AsyncStorage session persistence and app foreground-aware token refresh |
| Backend | Supabase Auth, Postgres, RLS, Realtime, Storage, Deno Edge Functions |
| Media | `react-native-image-picker`, `react-native-blob-util`, `base64-arraybuffer`; Supabase Storage |
| Purchases | Polar hosted checkout and customer portal |
| Native platforms | Android and iOS project directories; native modules require native builds |
| Build tooling | React Native CLI, Metro, Babel, TypeScript, ESLint, Jest |

Dependency versions are declared in `package.json`; this table is a summary, not a lockfile substitute. There is no web application target documented here.

## 3. Source layout and responsibilities

| Path | Responsibility |
| --- | --- |
| `App.tsx` | App composition, session restore, initial route selection, profile/partner/entitlement hydration, auth-change handling, and account-level pairing subscription |
| `app/` | Sign-up/login/invitation and feature screens; grouped screen paths under `(tabs)` are legacy organization and do not imply a bottom-tab navigator |
| `navigation/` | React Navigation reference and compatibility router API used by screens |
| `components/` | Reusable UI elements |
| `providers/` | App-wide toast context/provider |
| `hooks/` | Typed Redux hooks and auth-related hooks |
| `redux/` | Redux store, persisted user slice, quotes slice |
| `utils/supabase/` | Supabase singleton, pair helpers, media helpers, and chat queries/writes |
| `constants/`, `types/` | Static quiz starters, colors, and shared type declarations |
| `supabase/migrations/` | Ordered database schema, functions, grants, triggers, RLS, Storage policies, and Realtime publication changes |
| `supabase/functions/` | AI coach, Polar checkout/webhook/portal, legacy RevenueCat webhook, and expired-snap cleanup functions |
| `ios/`, `android/` | Native platform projects and app configuration |

The old route names and `utils/legacy-firebase-config.json` are migration-era artifacts. Screens inspected in the current app call Supabase; the legacy Firebase configuration is retained for a possible data export/cutover and is not the active backend client.

## 4. Architectural boundaries

### Mobile presentation and application state

Screens own feature presentation and most feature-specific loading/mutation logic. Shared backend calls (pairing, profile, media, chat helpers) live in `utils/supabase`. `App.tsx` is the composition root and central account lifecycle coordinator. Redux stores user/partner/session-derived display state and small UI values; Supabase remains authoritative for persisted business data. The persisted Redux user object is a cache, not an authorization credential.

### Backend and authorization

The app uses the Supabase publishable/anon key. Authorization for client data access is enforced by Postgres RLS and Storage policies, with the authenticated user's Supabase JWT. Important multi-row/privileged operations are implemented as database RPCs or Edge Functions. The service-role key is server-only. A client screen hiding an action is not an authorization boundary.

### Realtime

The app subscribes to account pairing changes in `App.tsx`, incoming pairing requests in `viewReq.tsx`, chat messages in `Chats.tsx`, quiz changes in the quiz list, and shared-life entities in `Together.tsx`. Realtime accelerates updates; screens also load data from Postgres. Message history loads the latest 50 rows and pages backward using `(created_at, id)` ordering. A database publication is configured by migrations for the listed entities.

### Media

`private-media` stores couple-scoped private media, including quiz images and temporary daily snaps. Object paths begin with a couple UUID; RLS checks current membership. Private-media reads use signed URLs. Snap rows and object reads expire after 24 hours, while a cleanup function removes expired objects and rows. `public-content` is readable publicly and is used for public content such as quiz starter media where configured. Bucket creation/configuration and deployed policies must match migration assumptions.

## 5. Account and request flows

### Session startup

1. Supabase Auth restores a session from AsyncStorage.
2. `App.tsx` selects Login when there is no session; otherwise it loads the user's profile, active couple/partner if any, and entitlement concurrently.
3. It maps profile fields into the Redux user/partner shape, attaches active couple state and the `entitlements.active` value, then routes to Home.
4. On sign-in/sign-out, the app resets navigation appropriately. Pair membership changes trigger account hydration again through Realtime.
5. If signed-in hydration fails, the app clears the account cache, returns to Login, displays a toast, and signs out.

The `withAuth` helper also exists for route-level behavior; account authorization still depends on Supabase Auth and RLS.

### Pairing

The sender looks up a recipient by email through `find_profile_by_email`, inserts a pending `pairing_requests` row, and the recipient accepts through `accept_pairing_request`. Database logic creates or reconnects the couple and maintains membership. Ending a relationship calls `end_active_couple`. The reconnect migration reactivates the prior couple for the same two accounts so couple-ID-linked history can return. RLS distinguishes active members (current shared access) from participants (including previously ended relationships for limited historical operations); consult the migration policies for each table.

### Chat

Each message is an independent `messages` row with a server-generated UUID. The client loads and pages records, inserts messages, subscribes to changes, and supports read receipts, edits, soft deletion, and reply references. Database triggers set the sender display name and update score atomically. The database guards permitted edits. Chat is not end-to-end encrypted.

### AI coach

The client saves the user's prompt in `ai_coach_messages` under their private `ai_coach_conversations` row, then invokes `relationship-coach` with the signed-in JWT and saved message IDs. RLS exposes each AI conversation only to its owner. A database trigger enforces a 50-user-message cap per conversation. The function verifies the user, active two-person couple, conversation owner, and both partners' explicit expanded-context consent. It loads a bounded history from the private AI chat and samples shared bios, couple messages, memories, plans, goals, shared links, and quiz titles the user played. Private cycle data and quiz answers are excluded. The response is saved as an assistant message with service-role access. Provider retention is governed by the selected provider's terms/configuration.

### Subscriptions

Polar checkout runs in the `polar-checkout` Edge Function. It reserves first-200 lifetime seats atomically, verifies the configured product's price and billing mode, and creates a hosted checkout. The signed `polar-webhook` handler claims the seats or projects subscription status into `entitlements`. The `polar-customer-portal` function opens hosted subscription management for the payer. The app reads entitlement state from Supabase; RLS and server function checks enforce access.

## 6. Data model map

The complete schema is defined by the SQL migrations; the following is the domain-level map (not a substitute for column definitions or constraints).

| Domain | Tables / principal relationships |
| --- | --- |
| Identity | Supabase Auth user → `profiles` (profile ID is the Auth UUID; includes profile, timezone, and AI consent fields) |
| Couple lifecycle | `couples` ← `couple_members`; `pairing_requests` links sender and recipient; couple records have active/ended lifecycle |
| Chat | `messages` belongs to a couple and sender; optional `reply_to_id`; includes read/edit/delete timestamps |
| Memories | `memories` belongs to couple/user and can reference private media |
| Quizzes | `quizzes` → `quiz_questions` → `quiz_options`; `quiz_answer_keys`; `quiz_attempts` → `quiz_answers`; scored and conversation modes |
| To-do list | `things_to_do` belongs to couple, with creator/completion fields |
| Pro billing | `entitlements`, founder seat reservations and claimed seats, synced by Polar webhook |
| Everyday Together | `shared_statuses`, `shared_calendar_events`, `shared_goals`, `shared_notes`, `shared_links`, `shared_sketchboards` scoped to couple |
| Cycle tracking | `period_tracker_preferences` per user/couple and `period_logs`; includes opt-in sharing, cycle/period length, tracking preference, and timezone-aware start/end timestamps |
| Daily snaps | `shared_daily_snaps` for expiring media and `shared_daily_streak_days` for date-only streak history |
| Private AI coach chats | `ai_coach_conversations` per user and couple; `ai_coach_messages` cascade with each chat |

`find_profile_by_email`, `accept_pairing_request`, `end_active_couple`, quiz creation/submission/results RPCs, sketchboard append/clear RPCs, and access-check helper functions centralize validation/atomic operations. See SQL for signatures and exact constraints.

## 7. Security and privacy model

- RLS is enabled on application tables. Policies scope profiles, pairing requests, couple data, entitlements, and shared tools to the owner, recipient/sender, or relevant couple participant as appropriate.
- Active couple membership gates live shared data and private media. Ending a couple revokes active-couple access, even where historical records remain.
- Period data is private to its owner by default. The owner controls partner visibility; a later migration permits the opted-in partner to add/edit cycle entries. Explain consent clearly because partner edit rights follow sharing consent.
- AI context is gated server-side on both partners' stored expanded-context consent. Consent can be revoked from the Relationship Guide screen. Private AI chats are owner-only and capped at 50 user messages; the model sees only bounded recent chat history and a limited sample of couple activity.
- Polar webhook signatures are validated with the configured signing secret; billing and cleanup functions use service-role access only on the server.
- Never put service-role credentials, Polar credentials, or AI provider credentials in the mobile `.env`. Values in the native app are extractable; Supabase URL/anon key are public client configuration, with RLS and server-side controls providing protection.
- Notes/checklists and chat are ordinary database records and are not end-to-end encrypted. Signed URLs are time-limited access URLs, not end-to-end encryption.
- Retained legacy Firebase configuration should be treated as sensitive project metadata. Remove it after migration/cutover no longer requires it and rotate any exposed credentials.

## 8. Deployment and configuration

### Mobile environment

Copy `.env.example` to `.env` and set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `REVENUECAT_IOS_KEY`, and `REVENUECAT_ANDROID_KEY`. `.env` is local configuration and should not contain server secrets. Build native apps with Node.js 22.11+, Android Studio/JDK 17 for Android, or Xcode/CocoaPods on macOS for iOS.

### Supabase environment

1. Link the Supabase CLI to the intended project and apply the ordered migrations with `npx supabase db push`.
2. Enable/configure email-password Auth and production email redirect/confirmation URLs.
3. Ensure Storage buckets and policies match `private-media` and `public-content` assumptions.
4. Set `AI_CHAT_COMPLETIONS_URL`, `AI_PROVIDER_API_KEY`, `AI_PROVIDER_MODEL`, and `REVENUECAT_WEBHOOK_SECRET` as Edge Function secrets. The project also needs standard Supabase URL, anon key, and service-role secret in the function runtime.
5. Deploy `relationship-coach`, `polar-checkout`, `polar-customer-portal`, `polar-webhook`, `polar-return`, and `expire-daily-snaps`. The Polar webhook is configured without JWT verification but validates its signature itself. The cleanup function accepts a signed-in user call and a scheduled service-role bearer call.
6. Configure four Polar products for the selected environment: founder single (€4 one-time), founder couple (€8 one-time), monthly single (€2.50/month), and monthly couple (€5/month). Set the corresponding `POLAR_*_PRODUCT_ID` secrets and configure the Polar webhook at `/functions/v1/polar-webhook` for checkout expiry, order payment/refunds, and subscription lifecycle events.
7. Schedule `expire-daily-snaps` every 15 minutes using the service-role bearer token in the scheduler's secret store. Never embed it in the app.

Useful local commands: `npm install`, `npm start`, `npm run android`, `npm run ios`, `npm run lint`, and `npm test`. The repository does not include a CI workflow, automated deployment pipeline, or confirmed production environment in the files inspected.

## 9. Migration and operational notes

- Migrations are append-only changes under `supabase/migrations/`; apply in timestamp order and review resulting schema before production rollout.
- The Firebase-to-Supabase migration is not automated by these SQL migrations. Export Firestore/Storage, map Firebase UIDs to Supabase Auth UUIDs, transform embedded arrays to relational rows, validate ownership/counts, and plan account relinking or password reset. Keep Firebase available until cutover is verified.
- Couple reconnection depends on the same two Supabase accounts. New account identities do not automatically recover old couple history.
- The expired-snap function processes at most 500 expired rows per call. The recurring schedule plus app-triggered cleanup supports continued deletion; monitor failures/backlog and storage removal.
- Realtime and Edge Function configuration in source does not prove the corresponding hosted settings are enabled or deployed.
- No production backup/restore policy, observability stack, analytics pipeline, incident procedure, or data-retention policy is specified in this repository. Establish these before scale or broad launch.

## 10. Architecture decisions and trade-offs visible in the implementation

| Decision | Benefit | Cost / consideration |
| --- | --- | --- |
| Supabase managed backend with client Data API | Fast iteration and shared Auth, Postgres, Storage, Realtime | Correctness/security depend on careful RLS, migrations, and environment discipline |
| Couple ID as shared-data boundary | Simple multi-feature ownership and history reconnection | Couple lifecycle/access policies must be consistently applied to every new table and bucket |
| Relational quiz/message records | Per-row realtime, paging, concurrent writes, and queryable history | More joins and schema/migration work than embedded documents |
| Redux persisted account projection | Quick app startup and shared UI state | Can become stale; backend remains authoritative and hydration must reconcile it |
| AI only through Edge Function | Provider secrets remain server-side; consent checked centrally | Provider availability, cost, and its data-retention terms remain external dependencies |
| Polar as billing integration | Hosted checkout/portal, limited founder lifetime seats, and webhook-based entitlement projection | Entitlement correctness depends on identity mapping, webhook validation, and delivery monitoring |

## 11. Recommended next architecture work

Prioritize: (1) integration tests for RLS and critical RPCs, particularly unpair/reconnect and period-consent cases; (2) CI for typecheck/lint/tests and migration validation; (3) production backup, error reporting, audit/logging, and webhook/snap-cleanup monitoring; (4) generated Supabase database types to reduce schema drift; (5) explicit account/data deletion and retention flows; (6) document AI provider retention and make the consent UX describe precisely what context leaves the app; (7) add a verified Firebase export/import runbook with reconciliation checks. These are recommendations, not claims that these features currently exist.

## 12. Source of truth

Use `App.tsx`, `package.json`, `utils/supabase/index.ts`, the feature screens, `supabase/migrations/*.sql`, `supabase/functions/*/index.ts`, `.env.example`, and `supabase/README.md` to verify implementation details. Where this document and executable schema differ, the code and latest applied migration govern.
