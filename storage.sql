-- ============================================================
--  تواصل — photos in answers (run this once, after schema.sql)
--  Paste the whole file in the Supabase SQL editor and press Run.
--  Safe to run twice.
-- ============================================================
--
--  What it does
--   1. adds answers.photo_path (a path inside the private bucket)
--   2. creates a PRIVATE bucket called "answers"
--   3. lets a signed-in user write only inside their own folder
--   4. lets a user read a photo only if they are its owner or if the
--      photo belongs to an answer they are allowed to see (same circle)
--
--  Nothing here makes a file public. The app asks for a signed link
--  that dies after an hour, and Supabase only signs a link if the
--  same row level security check passes.
-- ============================================================

-- 1. the column -------------------------------------------------

alter table public.answers
  add column if not exists photo_path text;

-- one photo per answer, and it has to live in the bucket below
alter table public.answers
  drop constraint if exists answers_photo_path_check;

alter table public.answers
  add constraint answers_photo_path_check
  check (photo_path is null or photo_path ~ '^[0-9a-f-]{36}/[0-9]{4}-[0-9]{2}-[0-9]{2}\.jpg$');

-- 2. the bucket (private, 2 MB ceiling, jpeg only) --------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('answers', 'answers', false, 2097152, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = 2097152,
      allowed_mime_types = array['image/jpeg'];

-- 3. storage policies -------------------------------------------

drop policy if exists "answer photos: read your circle" on storage.objects;
create policy "answer photos: read your circle"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'answers'
    and (
      split_part(name, '/', 1) = auth.uid()::text
      or exists (
        select 1
        from public.answers a
        where a.photo_path = storage.objects.name
          and public.shares_circle_with(a.user_id)
      )
    )
  );

drop policy if exists "answer photos: write your own folder" on storage.objects;
create policy "answer photos: write your own folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'answers'
    and split_part(name, '/', 1) = auth.uid()::text
  );

drop policy if exists "answer photos: replace your own" on storage.objects;
create policy "answer photos: replace your own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'answers'
    and split_part(name, '/', 1) = auth.uid()::text
  )
  with check (
    bucket_id = 'answers'
    and split_part(name, '/', 1) = auth.uid()::text
  );

drop policy if exists "answer photos: delete your own" on storage.objects;
create policy "answer photos: delete your own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'answers'
    and split_part(name, '/', 1) = auth.uid()::text
  );

-- done. nothing here gives anon any access.
