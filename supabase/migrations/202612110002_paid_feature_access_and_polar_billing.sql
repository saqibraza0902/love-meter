alter table public.entitlements
  add column if not exists provider_owner_user_id uuid references public.profiles(id) on delete set null;

drop index if exists public.entitlements_provider_order_id_key;
create index if not exists entitlements_provider_order_id_idx
  on public.entitlements(provider, provider_order_id) where provider_order_id is not null;
create index if not exists entitlements_provider_subscription_id_idx
  on public.entitlements(provider, provider_subscription_id) where provider_subscription_id is not null;

create or replace function public.has_active_pro_entitlement(target_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.entitlements e
    where e.user_id = target_user and e.active = true
  );
$$;
revoke all on function public.has_active_pro_entitlement(uuid) from public, anon;
grant execute on function public.has_active_pro_entitlement(uuid) to authenticated, service_role;

create table public.polar_founder_reservations (
  id uuid primary key default gen_random_uuid(),
  payer_user_id uuid not null references public.profiles(id) on delete cascade,
  beneficiary_user_id uuid not null references public.profiles(id) on delete cascade,
  partner_user_id uuid references public.profiles(id) on delete cascade,
  seat_count smallint not null check (seat_count in (1, 2)),
  status text not null default 'pending' check (status in ('pending', 'paid', 'released')),
  checkout_id text unique,
  order_id text,
  expires_at timestamptz not null default now() + interval '30 minutes',
  created_at timestamptz not null default now(),
  check ((seat_count = 1 and partner_user_id is null) or (seat_count = 2 and partner_user_id is not null))
);
create index polar_founder_reservations_pending on public.polar_founder_reservations(status, expires_at)
  where status = 'pending';

create table public.polar_founder_spots (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  payer_user_id uuid not null references public.profiles(id) on delete cascade,
  order_id text not null,
  granted_at timestamptz not null default now()
);
create index polar_founder_spots_order on public.polar_founder_spots(order_id);
create table public.polar_founder_capacity (
  id smallint primary key check (id = 1),
  seat_limit integer not null check (seat_limit = 200)
);
insert into public.polar_founder_capacity(id, seat_limit) values (1, 200);
alter table public.polar_founder_reservations enable row level security;
alter table public.polar_founder_spots enable row level security;
alter table public.polar_founder_capacity enable row level security;
revoke all on public.polar_founder_reservations, public.polar_founder_spots from anon, authenticated;
revoke all on public.polar_founder_capacity from anon, authenticated;
grant all on public.polar_founder_reservations, public.polar_founder_spots, public.polar_founder_capacity to service_role;

create function public.reserve_polar_founder_spots(target_payer uuid, target_beneficiary uuid, target_partner uuid, requested_seats smallint)
returns table(reservation_id uuid, remaining_spots integer)
language plpgsql security definer set search_path = '' as $$
declare claimed integer; held integer; new_id uuid;
begin
  if requested_seats not in (1, 2) or (requested_seats = 1 and target_partner is not null)
     or (requested_seats = 2 and target_partner is null) then
    raise exception 'Invalid founder seat selection';
  end if;
  if target_beneficiary <> target_payer and not exists (
    select 1 from public.couple_members mine
    join public.couple_members theirs on theirs.couple_id = mine.couple_id
    join public.couples c on c.id = mine.couple_id
    where mine.user_id = target_payer and theirs.user_id = target_beneficiary
      and mine.left_at is null and theirs.left_at is null and c.status = 'active'
  ) then raise exception 'The partner must belong to your active couple'; end if;
  if target_partner is not null and not exists (
    select 1 from public.couple_members mine
    join public.couple_members theirs on theirs.couple_id = mine.couple_id
    join public.couples c on c.id = mine.couple_id
    where mine.user_id = target_payer and theirs.user_id = target_partner
      and mine.left_at is null and theirs.left_at is null and c.status = 'active'
  ) then raise exception 'The partner must belong to your active couple'; end if;

  perform 1 from public.entitlements e
    where e.user_id in (target_beneficiary, target_partner) and e.active = true;
  if found then raise exception 'A selected person already has Pro access'; end if;

  perform 1 from public.polar_founder_capacity where id = 1 for update;
  update public.polar_founder_reservations r set status = 'released'
    where r.status = 'pending' and r.expires_at <= now();
  if exists (
    select 1 from public.polar_founder_reservations r
    where r.status = 'pending'
      and (r.payer_user_id in (target_payer, target_beneficiary, target_partner)
        or r.beneficiary_user_id in (target_payer, target_beneficiary, target_partner)
        or r.partner_user_id in (target_payer, target_beneficiary, target_partner))
  ) then raise exception 'A founder offer checkout is already open for a selected person'; end if;

  claimed := (select count(*)::integer from public.polar_founder_spots);
  held := coalesce((select sum(r.seat_count)::integer from public.polar_founder_reservations r where r.status = 'pending'), 0);
  if claimed + held + requested_seats > (select c.seat_limit from public.polar_founder_capacity c where c.id = 1) then
    return query select null::uuid, greatest((select c.seat_limit from public.polar_founder_capacity c where c.id = 1) - claimed - held, 0);
    return;
  end if;

  insert into public.polar_founder_reservations(payer_user_id, beneficiary_user_id, partner_user_id, seat_count)
    values (target_payer, target_beneficiary, target_partner, requested_seats) returning id into new_id;
  return query select new_id, greatest((select c.seat_limit from public.polar_founder_capacity c where c.id = 1) - claimed - held - requested_seats, 0);
end;
$$;
revoke all on function public.reserve_polar_founder_spots(uuid, uuid, uuid, smallint) from public, anon, authenticated;
grant execute on function public.reserve_polar_founder_spots(uuid, uuid, uuid, smallint) to service_role;

create function public.confirm_polar_founder_reservation(target_reservation uuid, target_order text, target_customer text, target_product text)
returns void language plpgsql security definer set search_path = '' as $$
declare reservation public.polar_founder_reservations%rowtype; beneficiary uuid;
begin
  select * into reservation from public.polar_founder_reservations where id = target_reservation for update;
  if not found then raise exception 'Founder reservation not found'; end if;
  if reservation.status = 'paid' then return; end if;
  if reservation.status <> 'pending' then raise exception 'Founder reservation is no longer available'; end if;

  insert into public.polar_founder_spots(user_id, payer_user_id, order_id)
    values (reservation.beneficiary_user_id, reservation.payer_user_id, target_order)
    on conflict (user_id) do nothing;
  if reservation.partner_user_id is not null then
    insert into public.polar_founder_spots(user_id, payer_user_id, order_id)
      values (reservation.partner_user_id, reservation.payer_user_id, target_order)
      on conflict (user_id) do nothing;
  end if;
  if (select count(*) from public.polar_founder_spots where order_id = target_order) <> reservation.seat_count then
    raise exception 'A founder seat has already been claimed';
  end if;

  foreach beneficiary in array array_remove(array[reservation.beneficiary_user_id, reservation.partner_user_id], null) loop
    insert into public.entitlements(
      user_id, plan, active, provider, provider_customer_id, provider_subscription_id,
      provider_order_id, provider_product_id, provider_owner_user_id, billing_type,
      current_period_end, updated_at
    ) values (
      beneficiary, 'pro', true, 'polar', target_customer, null,
      target_order, target_product, reservation.payer_user_id, 'one_time',
      null, now()
    )
    on conflict (user_id) do update set
      plan = 'pro', active = true, provider = 'polar',
      provider_customer_id = excluded.provider_customer_id,
      provider_subscription_id = null, provider_order_id = excluded.provider_order_id,
      provider_product_id = excluded.provider_product_id,
      provider_owner_user_id = excluded.provider_owner_user_id,
      billing_type = 'one_time', current_period_end = null, updated_at = now();
  end loop;
  update public.polar_founder_reservations set status = 'paid', order_id = target_order
    where id = target_reservation;
end;
$$;
revoke all on function public.confirm_polar_founder_reservation(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.confirm_polar_founder_reservation(uuid, text, text, text) to service_role;

create function public.release_polar_founder_reservation(target_checkout text)
returns void language sql security definer set search_path = '' as $$
  update public.polar_founder_reservations set status = 'released'
  where checkout_id = target_checkout and status = 'pending';
$$;
revoke all on function public.release_polar_founder_reservation(text) from public, anon, authenticated;
grant execute on function public.release_polar_founder_reservation(text) to service_role;

-- Cycle tracking is available only to accounts with active Pro access.
drop policy if exists "users manage own cycle sharing preference" on public.period_tracker_preferences;
drop policy if exists "partners see cycle sharing consent" on public.period_tracker_preferences;
drop policy if exists "users read own or consented partner cycle logs" on public.period_logs;
drop policy if exists "users add own cycle logs" on public.period_logs;
drop policy if exists "users update own cycle logs" on public.period_logs;
drop policy if exists "users delete own cycle logs" on public.period_logs;
drop policy if exists "owners or consented partners add cycle logs" on public.period_logs;
drop policy if exists "owners or consented partners update cycle logs" on public.period_logs;
drop policy if exists "owners or consented partners delete cycle logs" on public.period_logs;

create policy "paid users manage own cycle sharing preference" on public.period_tracker_preferences
  for all to authenticated using (user_id = auth.uid() and public.has_active_pro_entitlement(auth.uid()))
  with check (user_id = auth.uid() and public.is_couple_member(couple_id) and public.has_active_pro_entitlement(auth.uid()));
create policy "paid partners see cycle sharing consent" on public.period_tracker_preferences
  for select to authenticated using (user_id <> auth.uid() and public.is_couple_member(couple_id) and public.has_active_pro_entitlement(auth.uid()));
create policy "paid users read own or consented partner cycle logs" on public.period_logs
  for select to authenticated using (public.has_active_pro_entitlement(auth.uid()) and
    (user_id = auth.uid() or public.can_read_shared_period(user_id, couple_id)));
create policy "paid owners or consented partners add cycle logs" on public.period_logs
  for insert to authenticated with check (public.has_active_pro_entitlement(auth.uid()) and
    ((user_id = auth.uid() and public.is_couple_member(couple_id)) or public.can_manage_shared_period(user_id, couple_id)));
create policy "paid owners or consented partners update cycle logs" on public.period_logs
  for update to authenticated using (public.has_active_pro_entitlement(auth.uid()) and
    ((user_id = auth.uid() and public.is_couple_member(couple_id)) or public.can_manage_shared_period(user_id, couple_id)))
  with check (public.has_active_pro_entitlement(auth.uid()) and
    ((user_id = auth.uid() and public.is_couple_member(couple_id)) or public.can_manage_shared_period(user_id, couple_id)));
create policy "paid owners or consented partners delete cycle logs" on public.period_logs
  for delete to authenticated using (public.has_active_pro_entitlement(auth.uid()) and
    ((user_id = auth.uid() and public.is_couple_member(couple_id)) or public.can_manage_shared_period(user_id, couple_id)));

-- Every quiz deck, including built-in decks and image quizzes, requires Pro.
drop policy if exists "couple members read quizzes" on public.quizzes;
drop policy if exists "couple members create quizzes" on public.quizzes;
drop policy if exists "creator edits quizzes" on public.quizzes;
drop policy if exists "couple members read quiz questions" on public.quiz_questions;
drop policy if exists "quiz creator manages questions" on public.quiz_questions;
drop policy if exists "couple members read options" on public.quiz_options;
drop policy if exists "quiz creator manages options" on public.quiz_options;
drop policy if exists "quiz creator alone reads answer keys" on public.quiz_answer_keys;
drop policy if exists "quiz creator manages answer keys" on public.quiz_answer_keys;
drop policy if exists "user reads own quiz attempts" on public.quiz_attempts;
drop policy if exists "user manages own quiz attempt" on public.quiz_attempts;
drop policy if exists "attempt owner manages answers" on public.quiz_answers;
drop policy if exists "quiz creator reads submitted answers" on public.quiz_answers;

create policy "paid couple members read quizzes" on public.quizzes
  for select to authenticated using (public.is_couple_member(couple_id) and public.has_active_pro_entitlement(auth.uid()));
create policy "paid couple members create quizzes" on public.quizzes
  for insert to authenticated with check (creator_id = auth.uid() and public.is_couple_member(couple_id) and public.has_active_pro_entitlement(auth.uid()));
create policy "paid creators edit quizzes" on public.quizzes
  for update to authenticated using (creator_id = auth.uid() and public.is_couple_member(couple_id) and public.has_active_pro_entitlement(auth.uid()))
  with check (creator_id = auth.uid() and public.is_couple_member(couple_id) and public.has_active_pro_entitlement(auth.uid()));

create policy "paid members read quiz questions" on public.quiz_questions
  for select to authenticated using (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quizzes q where q.id = quiz_id and public.is_couple_member(q.couple_id)
  ));
create policy "paid quiz creators manage questions" on public.quiz_questions
  for all to authenticated using (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quizzes q where q.id = quiz_id and q.creator_id = auth.uid() and public.is_couple_member(q.couple_id)
  )) with check (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quizzes q where q.id = quiz_id and q.creator_id = auth.uid() and public.is_couple_member(q.couple_id)
  ));
create policy "paid members read quiz options" on public.quiz_options
  for select to authenticated using (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quiz_questions qq join public.quizzes q on q.id = qq.quiz_id
    where qq.id = question_id and public.is_couple_member(q.couple_id)
  ));
create policy "paid quiz creators manage options" on public.quiz_options
  for all to authenticated using (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quiz_questions qq join public.quizzes q on q.id = qq.quiz_id
    where qq.id = question_id and q.creator_id = auth.uid() and public.is_couple_member(q.couple_id)
  )) with check (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quiz_questions qq join public.quizzes q on q.id = qq.quiz_id
    where qq.id = question_id and q.creator_id = auth.uid() and public.is_couple_member(q.couple_id)
  ));
create policy "paid creators read quiz answer keys" on public.quiz_answer_keys
  for select to authenticated using (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quiz_questions qq join public.quizzes q on q.id = qq.quiz_id
    where qq.id = question_id and q.creator_id = auth.uid() and public.is_couple_member(q.couple_id)
  ));
create policy "paid creators manage quiz answer keys" on public.quiz_answer_keys
  for all to authenticated using (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quiz_questions qq join public.quizzes q on q.id = qq.quiz_id
    where qq.id = question_id and q.creator_id = auth.uid() and public.is_couple_member(q.couple_id)
  )) with check (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quiz_questions qq join public.quizzes q on q.id = qq.quiz_id
    where qq.id = question_id and q.creator_id = auth.uid() and public.is_couple_member(q.couple_id)
  ));
create policy "paid users read quiz attempts" on public.quiz_attempts
  for select to authenticated using (public.has_active_pro_entitlement(auth.uid()) and (
    user_id = auth.uid() or exists (select 1 from public.quizzes q where q.id = quiz_id and q.creator_id = auth.uid() and public.is_couple_member(q.couple_id))
  ));
create policy "paid users manage own quiz attempt" on public.quiz_attempts
  for all to authenticated using (user_id = auth.uid() and public.has_active_pro_entitlement(auth.uid()))
  with check (user_id = auth.uid() and public.has_active_pro_entitlement(auth.uid()));
create policy "paid users manage own quiz answers" on public.quiz_answers
  for all to authenticated using (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quiz_attempts a where a.id = attempt_id and a.user_id = auth.uid()
  )) with check (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quiz_attempts a where a.id = attempt_id and a.user_id = auth.uid()
  ));
create policy "paid creators read submitted quiz answers" on public.quiz_answers
  for select to authenticated using (public.has_active_pro_entitlement(auth.uid()) and exists (
    select 1 from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id
    where a.id = attempt_id and q.creator_id = auth.uid() and public.is_couple_member(q.couple_id) and a.submitted_at is not null
  ));

drop policy if exists "active couple members access private media" on storage.objects;
create policy "active couple members access paid quiz media" on storage.objects
  for select to authenticated using (
    bucket_id = 'private-media' and exists (
      select 1 from public.couple_members cm join public.couples c on c.id = cm.couple_id
      where cm.user_id = auth.uid() and cm.left_at is null and c.status = 'active'
        and (storage.foldername(name))[1] = cm.couple_id::text
    ) and (coalesce((storage.foldername(name))[2] = 'quizzes', false) = false or public.has_active_pro_entitlement(auth.uid()))
  );
drop policy if exists "active members upload private media" on storage.objects;
create policy "active paid members upload quiz media" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'private-media' and exists (
      select 1 from public.couple_members cm join public.couples c on c.id = cm.couple_id
      where cm.user_id = auth.uid() and cm.left_at is null and c.status = 'active'
        and (storage.foldername(name))[1] = cm.couple_id::text
    ) and (coalesce((storage.foldername(name))[2] = 'quizzes', false) = false or public.has_active_pro_entitlement(auth.uid()))
  );

create or replace function public.create_quiz(target_couple uuid, quiz_name text, quiz_questions jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare quiz_uuid uuid; q jsonb; o jsonb; question_uuid uuid; option_uuid uuid; q_position integer; o_position integer;
begin
  if not public.has_active_pro_entitlement(auth.uid()) then raise exception 'Love Meter Pro is required to use quizzes'; end if;
  if not public.is_couple_member(target_couple) then raise exception 'Not a member of this couple'; end if;
  if jsonb_typeof(quiz_questions) <> 'array' or jsonb_array_length(quiz_questions) = 0 then raise exception 'Quiz needs at least one question'; end if;
  insert into public.quizzes (couple_id, creator_id, name) values (target_couple, auth.uid(), trim(quiz_name)) returning id into quiz_uuid;
  q_position := 0;
  for q in select value from jsonb_array_elements(quiz_questions) loop
    insert into public.quiz_questions (quiz_id, position, question) values (quiz_uuid, q_position, q->>'question') returning id into question_uuid;
    o_position := 0;
    for o in select value from jsonb_array_elements(q->'options') loop
      insert into public.quiz_options (question_id, position, text, image_path)
        values (question_uuid, o_position, coalesce(o->>'text',''), o->>'image_path') returning id into option_uuid;
      if o_position = (q->>'correctIndex')::integer then
        insert into public.quiz_answer_keys (question_id, correct_option_id) values (question_uuid, option_uuid);
      end if;
      o_position := o_position + 1;
    end loop;
    if not exists (select 1 from public.quiz_answer_keys k where k.question_id = question_uuid) then raise exception 'Invalid correct option'; end if;
    q_position := q_position + 1;
  end loop;
  return quiz_uuid;
end;
$$;

create or replace function public.create_conversation_quiz(target_couple uuid, quiz_name text, quiz_questions jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare quiz_uuid uuid; q jsonb; o jsonb; question_uuid uuid; q_position integer; o_position integer;
begin
  if not public.has_active_pro_entitlement(auth.uid()) then raise exception 'Love Meter Pro is required to use quizzes'; end if;
  if not public.is_couple_member(target_couple) then raise exception 'Not a member of this couple'; end if;
  if jsonb_typeof(quiz_questions) <> 'array' or jsonb_array_length(quiz_questions) = 0 then raise exception 'Quiz needs at least one question'; end if;
  insert into public.quizzes (couple_id, creator_id, name, quiz_mode)
    values (target_couple, auth.uid(), trim(quiz_name), 'conversation') returning id into quiz_uuid;
  q_position := 0;
  for q in select value from jsonb_array_elements(quiz_questions) loop
    if jsonb_typeof(q->'options') <> 'array' or jsonb_array_length(q->'options') < 2 then raise exception 'Each question needs at least two options'; end if;
    insert into public.quiz_questions (quiz_id, position, question) values (quiz_uuid, q_position, q->>'question') returning id into question_uuid;
    o_position := 0;
    for o in select value from jsonb_array_elements(q->'options') loop
      insert into public.quiz_options (question_id, position, text, image_path) values (question_uuid, o_position, coalesce(o->>'text',''), o->>'image_path');
      o_position := o_position + 1;
    end loop;
    q_position := q_position + 1;
  end loop;
  return quiz_uuid;
end;
$$;
revoke all on function public.create_quiz(uuid, text, jsonb) from public;
revoke all on function public.create_conversation_quiz(uuid, text, jsonb) from public;
grant execute on function public.create_quiz(uuid, text, jsonb) to authenticated;
grant execute on function public.create_conversation_quiz(uuid, text, jsonb) to authenticated;

create or replace function public.submit_quiz(target_quiz uuid, submitted_answers jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare quiz_row public.quizzes%rowtype; attempt_uuid uuid; answer jsonb;
begin
  if not public.has_active_pro_entitlement(auth.uid()) then raise exception 'Love Meter Pro is required to use quizzes'; end if;
  select * into quiz_row from public.quizzes where id = target_quiz;
  if not found or not public.is_couple_member(quiz_row.couple_id) then raise exception 'Quiz not found'; end if;
  if quiz_row.creator_id = auth.uid() then raise exception 'Quiz creator cannot submit their own quiz'; end if;
  if exists (select 1 from public.quiz_attempts where quiz_id = target_quiz and user_id = auth.uid()) then raise exception 'Quiz already submitted'; end if;
  insert into public.quiz_attempts (quiz_id, user_id) values (target_quiz, auth.uid()) returning id into attempt_uuid;
  for answer in select value from jsonb_array_elements(submitted_answers) loop
    if not exists (
      select 1 from public.quiz_questions qq join public.quiz_options qo on qo.question_id = qq.id
      where qq.quiz_id = target_quiz and qq.id = (answer->>'question_id')::uuid and qo.id = (answer->>'option_id')::uuid
    ) then raise exception 'Answer does not belong to this quiz'; end if;
    insert into public.quiz_answers (attempt_id, question_id, option_id) values (attempt_uuid, (answer->>'question_id')::uuid, (answer->>'option_id')::uuid);
  end loop;
  if (select count(*) from public.quiz_answers where attempt_id = attempt_uuid) < (select count(*) from public.quiz_questions where quiz_id = target_quiz) then
    raise exception 'Answer every question before submitting';
  end if;
  update public.quiz_attempts set submitted_at = now() where id = attempt_uuid;
  return attempt_uuid;
end;
$$;
grant execute on function public.submit_quiz(uuid, jsonb) to authenticated;

create or replace function public.get_quiz_results(target_attempt uuid)
returns table (question_id uuid, correct_option_position integer, answer_position integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_active_pro_entitlement(auth.uid()) then raise exception 'Love Meter Pro is required to use quizzes'; end if;
  if not exists (select 1 from public.quiz_attempts a where a.id = target_attempt and a.user_id = auth.uid() and a.submitted_at is not null) then
    raise exception 'Submitted attempt not found';
  end if;
  return query
    select qq.id, correct.position, answer.position
    from public.quiz_attempts a join public.quiz_questions qq on qq.quiz_id = a.quiz_id
    join public.quiz_answer_keys k on k.question_id = qq.id
    join public.quiz_options correct on correct.id = k.correct_option_id
    left join public.quiz_answers qa on qa.attempt_id = a.id and qa.question_id = qq.id
    left join public.quiz_options answer on answer.id = qa.option_id
    where a.id = target_attempt;
end;
$$;
grant execute on function public.get_quiz_results(uuid) to authenticated;
