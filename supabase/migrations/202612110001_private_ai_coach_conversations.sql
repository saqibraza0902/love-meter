alter table public.profiles
  add column if not exists ai_relationship_context_consent_at timestamptz;
grant update (ai_relationship_context_consent_at) on public.profiles to authenticated;

create table if not exists public.ai_coach_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  couple_id uuid not null references public.couples(id) on delete cascade,
  title text not null default 'New conversation' check (char_length(title) between 1 and 120),
  user_turn_count integer not null default 0 check (user_turn_count between 0 and 50),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_coach_conversations_owner_updated
  on public.ai_coach_conversations(user_id, couple_id, updated_at desc);

create table if not exists public.ai_coach_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_coach_conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 12000),
  created_at timestamptz not null default now()
);

create index if not exists ai_coach_messages_conversation_created
  on public.ai_coach_messages(conversation_id, created_at, id);

alter table public.ai_coach_conversations enable row level security;
alter table public.ai_coach_messages enable row level security;

grant select, insert, delete on public.ai_coach_conversations to authenticated;
grant select, insert on public.ai_coach_messages to authenticated;
grant all on public.ai_coach_conversations, public.ai_coach_messages to service_role;

drop policy if exists "users read their own AI coach conversations" on public.ai_coach_conversations;
create policy "users read their own AI coach conversations"
  on public.ai_coach_conversations for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "users create private AI coach conversations for their active couple" on public.ai_coach_conversations;
create policy "users create private AI coach conversations for their active couple"
  on public.ai_coach_conversations for insert to authenticated
  with check (user_id = auth.uid() and public.is_couple_member(couple_id));
drop policy if exists "users delete their own AI coach conversations" on public.ai_coach_conversations;
create policy "users delete their own AI coach conversations"
  on public.ai_coach_conversations for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "users read their own AI coach messages" on public.ai_coach_messages;
create policy "users read their own AI coach messages"
  on public.ai_coach_messages for select to authenticated
  using (user_id = auth.uid() and exists (
    select 1 from public.ai_coach_conversations c
    where c.id = conversation_id and c.user_id = auth.uid()
  ));
drop policy if exists "users add their own prompts to their private AI chats" on public.ai_coach_messages;
create policy "users add their own prompts to their private AI chats"
  on public.ai_coach_messages for insert to authenticated
  with check (role = 'user' and user_id = auth.uid() and exists (
    select 1 from public.ai_coach_conversations c
    where c.id = conversation_id and c.user_id = auth.uid()
      and public.is_couple_member(c.couple_id)
  ));

create or replace function public.enforce_ai_coach_turn_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare conversation_owner uuid; current_turn_count integer;
begin
  if new.role <> 'user' then return new; end if;

  select c.user_id, c.user_turn_count
    into conversation_owner, current_turn_count
    from public.ai_coach_conversations c
    where c.id = new.conversation_id
    for update;

  if not found or conversation_owner <> new.user_id then
    raise exception 'AI coach conversation not found';
  end if;
  if current_turn_count >= 50 then
    raise exception 'This conversation has reached its 50 message limit. Start a new chat to continue.';
  end if;

  update public.ai_coach_conversations c
    set user_turn_count = current_turn_count + 1,
        updated_at = now(),
        title = case
          when current_turn_count = 0 and c.title = 'New conversation'
            then left(regexp_replace(trim(new.content), '\s+', ' ', 'g'), 120)
          else c.title
        end
    where c.id = new.conversation_id;
  return new;
end;
$$;
revoke all on function public.enforce_ai_coach_turn_limit() from public, anon, authenticated;

drop trigger if exists ai_coach_messages_enforce_turn_limit on public.ai_coach_messages;
create trigger ai_coach_messages_enforce_turn_limit
  before insert on public.ai_coach_messages
  for each row execute procedure public.enforce_ai_coach_turn_limit();

create or replace function public.touch_ai_coach_conversation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.ai_coach_conversations
    set updated_at = now()
    where id = new.conversation_id;
  return new;
end;
$$;
revoke all on function public.touch_ai_coach_conversation() from public, anon, authenticated;

drop trigger if exists ai_coach_messages_touch_conversation on public.ai_coach_messages;
create trigger ai_coach_messages_touch_conversation
  after insert on public.ai_coach_messages
  for each row execute procedure public.touch_ai_coach_conversation();
