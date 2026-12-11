-- ============================================================
--  تواصل — Twasol
--  Full database setup for a new Supabase project.
--
--  How to run it:
--    Supabase dashboard → SQL Editor → New query → paste this
--    whole file → Run.
--
--  What it creates:
--    questions        bank of daily questions (seeded at the end)
--    profiles         one row per person: unique @username
--    circles          a small private circle, joined by invite code
--    circle_members   who is inside which circle
--    answers          one answer per person per day
--
--  Rules it enforces (row level security):
--    - you can only see people you share a circle with
--    - you can only see answers from your own circle
--    - one answer per day per person, and only for today's question
--    - circles can only be joined with the invite code
--    - nothing is visible to a signed-out visitor
--
--  Safe to run twice on the same project.
-- ============================================================

-- ------------------------------------------------------------
-- 0. the question bank and the date logic
-- ------------------------------------------------------------

create table if not exists public.questions (
  id     serial primary key,
  sort   int  not null unique,
  prompt text not null
);

-- "Today" is Cairo's today, so the question changes at midnight
-- in Egypt, not at UTC midnight.
create or replace function public.today_cairo()
returns date
language sql
stable
set search_path = public, pg_temp
as $$
  select (now() at time zone 'Africa/Cairo')::date
$$;

-- Which question belongs to a given date. Everyone gets the same
-- question on the same day, because it is derived from the date.
create or replace function public.question_for_date(p_date date)
returns table (id int, prompt text)
language sql
stable
set search_path = public, pg_temp
as $$
  select q.id, q.prompt
  from public.questions q
  where q.sort = (
    (greatest(p_date - date '2026-01-01', 0)
      % (select count(*)::int from public.questions)) + 1
  )
$$;

create or replace function public.question_id_for_date(p_date date)
returns int
language sql
stable
set search_path = public, pg_temp
as $$
  select id from public.question_for_date(p_date)
$$;

-- Today's question, in one call.
create or replace function public.today_question()
returns table (id int, prompt text, answer_date date)
language sql
stable
set search_path = public, pg_temp
as $$
  select q.id, q.prompt, public.today_cairo()
  from public.question_for_date(public.today_cairo()) q
$$;

-- ------------------------------------------------------------
-- 1. tables
--    All tables are created before any policy, because the
--    policies refer to each other.
-- ------------------------------------------------------------

create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  username     text not null,
  display_name text not null,
  created_at   timestamptz not null default now(),
  constraint username_format check (username ~ '^[a-z0-9][a-z0-9_.]{2,19}$'),
  constraint display_name_length check (char_length(btrim(display_name)) between 1 and 40)
);

-- usernames are unique regardless of case
create unique index if not exists profiles_username_unique
  on public.profiles (lower(username));

create table if not exists public.circles (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  invite_code text not null unique,
  created_by  uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table if not exists public.circle_members (
  circle_id uuid not null references public.circles(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (circle_id, user_id)
);

create index if not exists circle_members_user_idx
  on public.circle_members (user_id);

create table if not exists public.answers (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  answer_date date not null,
  question_id int  not null references public.questions(id),
  body        text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at  timestamptz not null default now(),
  unique (user_id, answer_date)
);

create index if not exists answers_date_idx
  on public.answers (answer_date);

alter table public.questions      enable row level security;
alter table public.profiles       enable row level security;
alter table public.circles        enable row level security;
alter table public.circle_members enable row level security;
alter table public.answers        enable row level security;

-- ------------------------------------------------------------
-- 2. lookup helpers
--    SECURITY DEFINER so that a policy can ask "do we share a
--    circle?" without hitting the policies on circle_members,
--    which would recurse forever.
-- ------------------------------------------------------------

create or replace function public.shares_circle_with(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_user = auth.uid() or exists (
    select 1
    from public.circle_members mine
    join public.circle_members theirs on theirs.circle_id = mine.circle_id
    where mine.user_id = auth.uid()
      and theirs.user_id = p_user
  )
$$;

create or replace function public.is_member(p_circle uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.circle_members m
    where m.circle_id = p_circle and m.user_id = auth.uid()
  )
$$;

-- ------------------------------------------------------------
-- 3. policies
-- ------------------------------------------------------------

drop policy if exists "questions readable by signed-in people" on public.questions;
create policy "questions readable by signed-in people"
  on public.questions for select
  to authenticated
  using (true);

drop policy if exists "profiles visible inside your circles" on public.profiles;
create policy "profiles visible inside your circles"
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or public.shares_circle_with(id));

drop policy if exists "you create your own profile" on public.profiles;
create policy "you create your own profile"
  on public.profiles for insert
  to authenticated
  with check (id = auth.uid());

drop policy if exists "you edit your own profile" on public.profiles;
create policy "you edit your own profile"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "circles you belong to" on public.circles;
create policy "circles you belong to"
  on public.circles for select
  to authenticated
  using (public.is_member(id));

drop policy if exists "circle creator can rename" on public.circles;
create policy "circle creator can rename"
  on public.circles for update
  to authenticated
  using (created_by = auth.uid())
  with check (created_by = auth.uid());

drop policy if exists "circle creator can delete" on public.circles;
create policy "circle creator can delete"
  on public.circles for delete
  to authenticated
  using (created_by = auth.uid());

drop policy if exists "members are visible to members" on public.circle_members;
create policy "members are visible to members"
  on public.circle_members for select
  to authenticated
  using (public.is_member(circle_id));

drop policy if exists "you can leave a circle" on public.circle_members;
create policy "you can leave a circle"
  on public.circle_members for delete
  to authenticated
  using (user_id = auth.uid());

-- There is no insert policy on circles or circle_members on
-- purpose: you can only create or join through the two functions
-- below, so nobody can add themselves to a circle by guessing ids.

drop policy if exists "answers of your circle" on public.answers;
create policy "answers of your circle"
  on public.answers for select
  to authenticated
  using (user_id = auth.uid() or public.shares_circle_with(user_id));

drop policy if exists "answer today, once" on public.answers;
create policy "answer today, once"
  on public.answers for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and answer_date = public.today_cairo()
    and question_id = public.question_id_for_date(answer_date)
  );

drop policy if exists "edit your own answer" on public.answers;
create policy "edit your own answer"
  on public.answers for update
  to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and question_id = public.question_id_for_date(answer_date)
  );

drop policy if exists "delete your own answer" on public.answers;
create policy "delete your own answer"
  on public.answers for delete
  to authenticated
  using (user_id = auth.uid());

-- ------------------------------------------------------------
-- 4. create and join
-- ------------------------------------------------------------

create or replace function public.create_circle(p_name text)
returns public.circles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code   text;
  v_circle public.circles;
begin
  if auth.uid() is null then
    raise exception 'لازم تسجل دخول الأول' using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'اختار يوزر الأول' using errcode = '42501';
  end if;

  if char_length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'اكتب اسم للدايرة' using errcode = '22023';
  end if;

  loop
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    exit when not exists (select 1 from public.circles where invite_code = v_code);
  end loop;

  insert into public.circles (name, invite_code, created_by)
  values (btrim(p_name), v_code, auth.uid())
  returning * into v_circle;

  insert into public.circle_members (circle_id, user_id)
  values (v_circle.id, auth.uid());

  return v_circle;
end;
$$;

create or replace function public.join_circle(p_code text)
returns public.circles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_circle public.circles;
begin
  if auth.uid() is null then
    raise exception 'لازم تسجل دخول الأول' using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'اختار يوزر الأول' using errcode = '42501';
  end if;

  select * into v_circle
  from public.circles
  where invite_code = upper(btrim(coalesce(p_code, '')));

  if not found then
    raise exception 'الكود مش صح' using errcode = 'P0002';
  end if;

  insert into public.circle_members (circle_id, user_id)
  values (v_circle.id, auth.uid())
  on conflict do nothing;

  return v_circle;
end;
$$;

-- ------------------------------------------------------------
-- 5. permissions
-- ------------------------------------------------------------

grant usage on schema public to authenticated;

grant select on public.questions to authenticated;

grant select, insert, update on public.profiles to authenticated;

grant select, update, delete on public.circles to authenticated;
grant select, delete on public.circle_members to authenticated;

grant select, insert, update, delete on public.answers to authenticated;

grant execute on function public.today_cairo() to authenticated;
grant execute on function public.question_for_date(date) to authenticated;
grant execute on function public.question_id_for_date(date) to authenticated;
grant execute on function public.today_question() to authenticated;
grant execute on function public.shares_circle_with(uuid) to authenticated;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.create_circle(text) to authenticated;
grant execute on function public.join_circle(text) to authenticated;

-- Signed-out visitors get nothing.
revoke all on public.questions, public.profiles, public.circles,
  public.circle_members, public.answers from anon;

revoke all on function public.create_circle(text) from public, anon;
revoke all on function public.join_circle(text) from public, anon;
revoke all on function public.shares_circle_with(uuid) from public, anon;
revoke all on function public.is_member(uuid) from public, anon;

-- ------------------------------------------------------------
-- 6. the questions
-- ------------------------------------------------------------

insert into public.questions (sort, prompt) values
  (1,  'إيه أول حاجة فكرت فيها أول ما صحيت النهاردة؟'),
  (2,  'حاجة صغيرة عملتها النهاردة وفرّحتك؟'),
  (3,  'لو بكرة يوم فاضي تمامًا، هتعمله إيه؟'),
  (4,  'إيه أحلى حاجة أكلتها الأسبوع ده؟'),
  (5,  'مين آخر واحد ضحّكك من قلبك؟'),
  (6,  'حاجة كنت خايف منها وعملتها؟'),
  (7,  'إيه الحاجة اللي مضايقاك دلوقتي ومش بتقولها لحد؟'),
  (8,  'لو ترجع بالزمن سنة، تقول لنفسك إيه؟'),
  (9,  'أغنية مش بتزهق منها مهما سمعتها؟'),
  (10, 'مكان بتحس فيه إنك في بيتك؟'),
  (11, 'إيه أصغر حاجة بتعملك راحة؟'),
  (12, 'حاجة اتعلمتها من حد مكانش متوقع؟'),
  (13, 'إيه اللي نفسك تتعلمه ومأجّله من زمان؟'),
  (14, 'حاجة في يومك مستحيل تتنازل عنها؟'),
  (15, 'آخر مرة قعدت مع نفسك من غير موبايل، كانت إمتى؟'),
  (16, 'لو هتكتب كتاب، هيكون عن إيه؟'),
  (17, 'مين اللي نفسك تشكره ومقلتش له؟'),
  (18, 'إيه أكتر حاجة بتخليك تحس إنك لوحدك؟'),
  (19, 'حاجة صغيرة نفسك حد يعملها لك؟'),
  (20, 'إيه أحلى خبر سمعته الشهر ده؟'),
  (21, 'لو عندك ساعة زيادة كل يوم، هتصرفها في إيه؟'),
  (22, 'حاجة بتخاف تفكر فيها؟'),
  (23, 'إيه الشيء اللي الناس بتغلط فيه فيك؟'),
  (24, 'صفة في نفسك نفسك تخلص منها؟'),
  (25, 'آخر حاجة عملتها لأول مرة؟'),
  (26, 'لو تسافر بكرة، تروح فين؟'),
  (27, 'إيه الحاجة اللي بتخليك تصحى بدري؟'),
  (28, 'حد وحشتك أيامه؟'),
  (29, 'حاجة بتحس إنك محتاج تقولها ومش لاقي طريقة؟'),
  (30, 'إيه أحلى حاجة حصلت لك في ٢٠٢٦؟')
on conflict (sort) do update set prompt = excluded.prompt;

-- ------------------------------------------------------------
-- 7. check it worked
--    This should return one row: today's question.
-- ------------------------------------------------------------
select * from public.today_question();
