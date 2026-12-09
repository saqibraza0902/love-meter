-- Love Meter demo fixture. Safe to re-run; the fixed UUIDs keep sample rows stable.
-- Test accounts (all use the password LoveTest123!):
--   alex.demo@love-meter.test / sam.demo@love-meter.test (active couple)
--   jordan.demo@love-meter.test / taylor.demo@love-meter.test (pending pairing request)
-- Do not load this fixture into a production project.

begin;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'alex.demo@love-meter.test', crypt('LoveTest123!', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"name":"Alex Demo"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'sam.demo@love-meter.test', crypt('LoveTest123!', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"name":"Sam Demo"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'jordan.demo@love-meter.test', crypt('LoveTest123!', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"name":"Jordan Demo"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'taylor.demo@love-meter.test', crypt('LoveTest123!', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"name":"Taylor Demo"}', now(), now())
on conflict (id) do update set
  email = excluded.email,
  encrypted_password = excluded.encrypted_password,
  email_confirmed_at = excluded.email_confirmed_at,
  raw_app_meta_data = excluded.raw_app_meta_data,
  raw_user_meta_data = excluded.raw_user_meta_data,
  updated_at = now();

insert into public.profiles (id, email, name, bio, ai_consent_at, time_zone)
values
 ('10000000-0000-4000-8000-000000000001', 'alex.demo@love-meter.test', 'Alex Demo', 'I love hiking, cooking together, and thoughtful surprises.', now(), 'Europe/Berlin'),
 ('10000000-0000-4000-8000-000000000002', 'sam.demo@love-meter.test', 'Sam Demo', 'Coffee fan, weekend explorer, and terrible movie quote expert.', now(), 'Europe/Berlin'),
 ('10000000-0000-4000-8000-000000000003', 'jordan.demo@love-meter.test', 'Jordan Demo', 'Testing the couple features with Taylor.', null, 'Europe/Berlin'),
 ('10000000-0000-4000-8000-000000000004', 'taylor.demo@love-meter.test', 'Taylor Demo', 'Ready to accept a pairing request.', null, 'Europe/Berlin')
on conflict (id) do update set
 email = excluded.email, name = excluded.name, bio = excluded.bio,
 ai_consent_at = excluded.ai_consent_at, time_zone = excluded.time_zone;

insert into public.couples (id, created_by, status)
values ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'active')
on conflict (id) do update set status = 'active', ended_at = null;

insert into public.couple_members (couple_id, user_id, left_at)
values
 ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', null),
 ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', null)
on conflict (couple_id, user_id) do update set left_at = null;

insert into public.pairing_requests (id, from_user_id, from_user_email, to_user_id, status)
values ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'jordan.demo@love-meter.test', '10000000-0000-4000-8000-000000000004', 'pending')
on conflict (id) do update set status = 'pending', responded_at = null;

insert into public.messages (id, couple_id, sender_id, sender_name, body, created_at, read_at)
values
 ('40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Alex Demo', 'I booked our little weekend escape for next month!', now() - interval '2 days', now() - interval '2 days'),
 ('40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'Sam Demo', 'That sounds perfect. I will bring the camera and snacks.', now() - interval '2 days' + interval '5 minutes', now() - interval '2 days'),
 ('40000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Alex Demo', 'What is one small thing I did this week that made you feel loved?', now() - interval '1 day', null),
 ('40000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'Sam Demo', 'You made coffee before my early meeting. I noticed!', now() - interval '23 hours', null)
on conflict (id) do update set body = excluded.body, read_at = excluded.read_at;

insert into public.memories (id, couple_id, created_by, memory_date, text)
values
 ('50000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', current_date - 14, 'Our first autumn picnic by the lake.'),
 ('50000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', current_date - 3, 'The rainy museum date that turned into our favorite day.')
on conflict (id) do update set text = excluded.text;

insert into public.quizzes (id, couple_id, creator_id, name, quiz_mode)
values
 ('60000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'How well do you know us?', 'scored'),
 ('60000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'Questions for our next date', 'conversation')
on conflict (id) do update set name = excluded.name, quiz_mode = excluded.quiz_mode;

insert into public.quiz_questions (id, quiz_id, position, question)
values
 ('61000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', 0, 'Where did we have our first coffee together?'),
 ('61000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000001', 1, 'Which weekend would Alex choose?'),
 ('61000000-0000-4000-8000-000000000003', '60000000-0000-4000-8000-000000000002', 0, 'What is a place you would love to visit together?'),
 ('61000000-0000-4000-8000-000000000004', '60000000-0000-4000-8000-000000000002', 1, 'What makes an ordinary evening feel special?')
on conflict (id) do update set question = excluded.question;

insert into public.quiz_options (id, question_id, position, text)
values
 ('62000000-0000-4000-8000-000000000001', '61000000-0000-4000-8000-000000000001', 0, 'The little cafe on Linden Street'),
 ('62000000-0000-4000-8000-000000000002', '61000000-0000-4000-8000-000000000001', 1, 'The train station'),
 ('62000000-0000-4000-8000-000000000003', '61000000-0000-4000-8000-000000000001', 2, 'A beach kiosk'),
 ('62000000-0000-4000-8000-000000000004', '61000000-0000-4000-8000-000000000002', 0, 'A quiet cabin and a long walk'),
 ('62000000-0000-4000-8000-000000000005', '61000000-0000-4000-8000-000000000002', 1, 'A packed city tour'),
 ('62000000-0000-4000-8000-000000000006', '61000000-0000-4000-8000-000000000002', 2, 'A day of errands'),
 ('62000000-0000-4000-8000-000000000007', '61000000-0000-4000-8000-000000000003', 0, 'Somewhere with mountains'),
 ('62000000-0000-4000-8000-000000000008', '61000000-0000-4000-8000-000000000003', 1, 'A city we have never explored'),
 ('62000000-0000-4000-8000-000000000009', '61000000-0000-4000-8000-000000000004', 0, 'Cooking something together'),
 ('62000000-0000-4000-8000-000000000010', '61000000-0000-4000-8000-000000000004', 1, 'A walk and an honest conversation')
on conflict (id) do update set text = excluded.text;

insert into public.quiz_answer_keys (question_id, correct_option_id)
values
 ('61000000-0000-4000-8000-000000000001', '62000000-0000-4000-8000-000000000001'),
 ('61000000-0000-4000-8000-000000000002', '62000000-0000-4000-8000-000000000004')
on conflict (question_id) do update set correct_option_id = excluded.correct_option_id;

insert into public.quiz_attempts (id, quiz_id, user_id, submitted_at)
values ('63000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', now() - interval '1 hour')
on conflict (id) do update set submitted_at = excluded.submitted_at;

insert into public.quiz_answers (attempt_id, question_id, option_id)
values
 ('63000000-0000-4000-8000-000000000001', '61000000-0000-4000-8000-000000000001', '62000000-0000-4000-8000-000000000001'),
 ('63000000-0000-4000-8000-000000000001', '61000000-0000-4000-8000-000000000002', '62000000-0000-4000-8000-000000000005')
on conflict (attempt_id, question_id) do update set option_id = excluded.option_id;

insert into public.things_to_do (id, slug, title, description, link)
values
 ('70000000-0000-4000-8000-000000000001', 'date-ideas', 'Cook a new recipe together', 'Pick a recipe neither of you has tried and make it together.', 'https://www.bbcgoodfood.com/recipes'),
 ('70000000-0000-4000-8000-000000000002', 'conversation-starters', 'Take a sunset walk', 'Leave your phones in your pockets and trade stories from childhood.', null)
on conflict (id) do update set title = excluded.title, description = excluded.description, link = excluded.link;

insert into public.shared_statuses (id, couple_id, user_id, body)
values
 ('71000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'On my way home, picking up dessert.'),
 ('71000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'Free after 18:30 for our movie night.')
on conflict (id) do update set body = excluded.body;

insert into public.shared_calendar_events (id, couple_id, created_by, title, details, event_kind, starts_at, ends_at)
values ('72000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Weekend market and brunch', 'Meet by the fountain at 10.', 'plan', now() + interval '2 days', now() + interval '2 days 2 hours')
on conflict (id) do update set title = excluded.title, details = excluded.details, starts_at = excluded.starts_at;

insert into public.shared_goals (id, couple_id, created_by, title, details, target_date)
values ('73000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'Plan a mountain weekend', 'Choose a trail and book a small guesthouse.', current_date + 45)
on conflict (id) do update set title = excluded.title, details = excluded.details, target_date = excluded.target_date;

insert into public.shared_notes (id, couple_id, created_by, title, content, category, pinned)
values
 ('74000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Weekend packing list', 'Camera\nWalking shoes\nReusable water bottles', 'checklist', true),
 ('74000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'Date night playlist', 'Songs for a slow evening together.', 'playlist', false)
on conflict (id) do update set title = excluded.title, content = excluded.content, category = excluded.category, pinned = excluded.pinned;

insert into public.shared_links (id, couple_id, created_by, title, url, kind)
values
 ('75000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Our cooking playlist', 'https://open.spotify.com/', 'playlist'),
 ('75000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'Movie to watch together', 'https://www.youtube.com/', 'watch')
on conflict (id) do update set title = excluded.title, url = excluded.url, kind = excluded.kind;

insert into public.shared_sketchboards (couple_id, strokes, updated_by)
values ('20000000-0000-4000-8000-000000000001', '[{"color":"#e36b78","width":4,"points":[{"x":0.15,"y":0.55},{"x":0.35,"y":0.35},{"x":0.55,"y":0.55}]}]'::jsonb, '10000000-0000-4000-8000-000000000001')
on conflict (couple_id) do update set strokes = excluded.strokes, updated_by = excluded.updated_by;

insert into public.period_tracker_preferences (user_id, couple_id, share_with_partner, tracks_periods)
values ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', true, true)
on conflict (user_id) do update set couple_id = excluded.couple_id, share_with_partner = true, tracks_periods = true;

insert into public.period_logs (id, couple_id, user_id, period_start, period_end, period_start_at, period_end_at, note)
values
 ('76000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', current_date - 32, current_date - 28, (now() - interval '32 days')::date + time '08:00', (now() - interval '28 days')::date + time '18:00', 'Demo cycle entry'),
 ('76000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', current_date - 4, null, (now() - interval '4 days')::date + time '08:00', null, '')
on conflict (id) do update set period_start = excluded.period_start, period_end = excluded.period_end, note = excluded.note;

insert into public.shared_daily_streak_days (id, couple_id, user_id, checkin_date)
values
 ('77000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', current_date - 2),
 ('77000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', current_date - 1),
 ('77000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', current_date - 2),
 ('77000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', current_date - 1)
on conflict (id) do update set checkin_date = excluded.checkin_date;

commit;
