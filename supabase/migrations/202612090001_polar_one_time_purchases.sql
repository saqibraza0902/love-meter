-- Keep the existing subscription columns so recurring billing can be re-enabled later.
alter table public.entitlements
  add column if not exists billing_type text not null default 'subscription'
    check (billing_type in ('one_time', 'subscription')),
  add column if not exists provider_order_id text,
  add column if not exists provider_product_id text;

create unique index if not exists entitlements_provider_order_id_key
  on public.entitlements(provider, provider_order_id)
  where provider_order_id is not null;

-- Retain a deduplicated record of Polar payment events for reconciliation and refunds.
create table if not exists public.payment_events (
  provider text not null,
  event_id text not null,
  event_type text not null,
  order_id text,
  user_id uuid references public.profiles(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

alter table public.payment_events enable row level security;
revoke all on public.payment_events from anon, authenticated;
