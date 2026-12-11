# Love Meter — Feature Documentation

> This guide documents user-facing behavior visible in the repository as of 8 November 2026. It describes the implemented product surface, not the deployment status of its services. Feature names and exact UI details may change as screens evolve.

## Product premise

Love Meter gives two people a private shared space for communication, playful activities, relationship routines, and day-to-day coordination. Account-specific information remains attached to each person; shared information is associated with their couple record and access is governed by Supabase policies.

## Account and relationship lifecycle

### Create an account and sign in

People sign up or log in using Supabase Auth email/password. The app restores the saved Auth session on startup, loads the account profile and entitlement state, and routes signed-in accounts to Home. The profile supports a name, bio, photo, timezone, and AI consent setting.

### Invite and pair with a partner

A signed-in person can send a pairing request using the partner's email. The recipient can view incoming requests and accept or reject them. Pairing establishes the shared couple identity used by chats, quizzes, memories, to-do items, and the everyday shared space. The app listens for changes to pairing membership and refreshes account state.

### End or reconnect a pairing

An active pairing can be ended. Historical couple-scoped data remains associated with that couple record. If the same two Supabase accounts pair again, the backend can reconnect the most recent ended couple so that its shared history becomes available again. This does not automatically migrate legacy Firebase accounts or records.

## Communication and shared activities

### Couple chat

Partners can send messages, reply to a message, edit their own message, soft-delete a message, and see read status. Messages sync across devices through Realtime. History is fetched in pages, starting with the latest 50 messages. New messages are separate rows so simultaneous sends do not replace one another. Chat data is stored in Supabase and is not end-to-end encrypted.

### Memories

The Memories screen provides a shared place for couple memories. Records are stored in the backend and are couple-scoped. Media is stored privately where used, and access relies on the active couple's membership policy.

### Quizzes

Partners with active Pro access can browse shared quizzes, create quizzes, and take them. A quiz can include multiple questions/options and option images. Scored quizzes use an answer key and report attempt results; conversation quizzes are prompts for discussion and do not require a correct answer. The quiz list reflects partner activity. Pro is also required for the period tracker and relationship guide; database policies and Edge Functions enforce the paid gates.

### Things to do together

Partners can add shared activities to a to-do list and view an item detail. Items belong to the couple so they are visible in the shared space. The exact completion/editing affordances are defined by the current screens and row policies.

### Couple cycle tracker

People can record cycle/period entries and configure cycle length and period length. Tracking and sharing are separate preferences: entries are private to their owner by default, and the owner controls whether the partner can see them. With sharing enabled, the partner can add or edit entries under the current policy. Entries support timezone-aware start/end times while preserving date-only legacy records. Cycle predictions are planning estimates, not medical advice.

## Everyday Together shared space

The Together screen brings daily coordination into one couple-scoped area:

- **Status check-ins:** share a short current status with the partner.
- **Timezone clocks:** see local times for both partners using profile timezone information.
- **Shared calendar:** record plans and work shifts.
- **Future goals:** keep couple goals in one list.
- **Pinned notes and checklists:** keep practical reminders available to both partners.
- **Watch/listen links:** save links to media services and open them. Playback is not synchronized and the app does not share a screen.
- **Shared sketchboard:** append strokes to a realtime shared canvas and clear it. Database RPCs validate strokes and bound canvas size.
- **Cycle log:** a shared-space view of period entries subject to each person's tracking/sharing preferences.
- **Daily photo snaps:** post a photo and short status for the couple. Snap media is private and expires after 24 hours; a scheduled function removes expired files and records.
- **Daily streak history:** date-only history tracks check-in days for each partner. It is distinct from the expiring snap image itself.

Everyday Together is for a two-person couple. The current schema does not create family or group workspaces.

## Relationship coach (AI)

The relationship coach keeps separate, private conversation histories for each signed-in user. Each conversation accepts up to 50 user messages; saved messages remain available when the user returns, while the model receives a bounded recent conversation history on each request. With new, explicit consent from both partners, the server can also send bios, recent couple chat, shared memories, calendar plans, goals, watch/playlist link titles, and quiz decks the user played. Private cycle tracker data and quiz answers are excluded. Both partners can revoke their context consent. Provider-side handling follows the selected provider's retention and processing terms. The coach offers general communication support, not diagnosis or therapy.

## Profile, settings, and policies

Settings expose profile management, subscription status/management, privacy policy, terms, and account relationship controls. User profile data is separate from couple shared data. The backend controls which profile fields partners can see and which fields the owner can update.

## Pro access and Polar billing

Polar sells Pro access. The first 200 covered people can buy lifetime access for €4 each; a two-person checkout uses two founding seats and costs €8. Once those seats are claimed or reserved, the offers are €2.50 per person per month (€5 for two). A paying member can also buy a separate partner seat later. The payer can cancel monthly access through Polar's customer portal; access remains until the paid period ends. Polar webhook events update Supabase entitlements, and RLS plus Edge Functions enforce access. RevenueCat support remains in the codebase for legacy store entitlements only.

## Feature and data map

| Feature | Main data/service | Access or lifecycle rule |
| --- | --- | --- |
| Account/profile | Supabase Auth, `profiles` | Owner plus allowed active-partner profile access |
| Pairing | `pairing_requests`, `couples`, `couple_members` | Request participants; active membership for shared live features |
| Chat | `messages` | Couple participants/members per table policy; message edits are guarded |
| Memories | `memories`, private media | Couple-scoped; private object access policy |
| Quizzes | `quizzes`, questions/options/keys/attempts/answers | Active couple members with active Pro; scoring and answer validation through RPCs |
| Things to do | `things_to_do` | Couple-scoped |
| Everyday Together | `shared_*` tables | Active couple members; sketch writes use RPC validation |
| Cycle tracker | `period_tracker_preferences`, `period_logs` | Owner by default; partner access/edit requires owner sharing consent |
| Snaps | `shared_daily_snaps`, `shared_daily_streak_days`, `private-media` | Couple-only; snap media/rows expire after 24 hours; streak dates remain |
| Relationship coach | `ai_coach_conversations`, `ai_coach_messages`, Edge Function + AI provider | Conversations are private to their owner; 50 user messages per conversation; both partners consent to shared context |
| Pro billing | Polar + `entitlements` | Polar orders/subscriptions reflected through signed webhook; first 200 covered people can claim lifetime access |

## Current limitations to communicate accurately

- The app's backend is Supabase. Firebase configuration retained in the repository is for legacy migration work; it does not mean the current features are backed by Firebase.
- Private cloud records and media access are protected by backend policies, but chat and notes are not end-to-end encrypted.
- Daily snaps expire, but streak history is retained separately.
- The watch/listen area saves service links; it does not synchronize playback.
- AI receives profile bios, the question, and recent chat context only after both partners opt in. The provider is an external service.
- Subscription setup in code does not prove store products or webhook delivery are live.
- The cycle tracker stores user-entered cycle data and configurable lengths; avoid presenting predictions as medical guidance.

## Suggested product roadmap (not currently claimed as built)

1. Add account export/deletion and explain how deleting an account affects the shared couple history.
2. Add granular consent controls and a visible history of AI data use; document the configured model provider's retention behavior.
3. Add app lock/biometric privacy, notification privacy controls, and optional chat/media retention settings.
4. Add robust error reporting, offline/poor-network states, and accessibility/localization coverage.
5. Validate cycle-tracker wording and boundaries with appropriate health/privacy review before expanding predictions.
6. Add onboarding that shows partner invitation, data-sharing boundaries, and subscription terms before asking for sensitive data.

These ideas are product recommendations only; they are not statements about the current implementation.
