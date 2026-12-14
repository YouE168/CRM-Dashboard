-- Mentor payments (paid vs unpaid hours) and W-9 storage.
-- Run once in the Supabase SQL editor. Safe to run more than once.
-- Requires: mentee_sessions, mentors, users tables (already exist).

-- ---------------------------------------------------------------
-- 1) Helper functions (SECURITY DEFINER so policies never recurse)
-- ---------------------------------------------------------------
create or replace function public.mp_is_staff()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.users u
    where u.id = auth.uid() and u.primary_role in ('admin', 'staff')
  );
$$;

-- The mentors-roster name for the signed-in user (matched by email).
create or replace function public.mp_my_mentor_name()
returns text
language sql stable security definer set search_path = public as $$
  select m.name
  from public.mentors m
  join public.users u on lower(u.email) = lower(m.email)
  where u.id = auth.uid()
  limit 1;
$$;

-- The signed-in user is this mentor (by mentors.id).
create or replace function public.w9_is_mentor(mid uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.mentors m
    join public.users u on lower(u.email) = lower(m.email)
    where m.id = mid and u.id = auth.uid()
  );
$$;

revoke all on function public.mp_is_staff() from public, anon;
revoke all on function public.mp_my_mentor_name() from public, anon;
revoke all on function public.w9_is_mentor(uuid) from public, anon;
grant execute on function public.mp_is_staff() to authenticated;
grant execute on function public.mp_my_mentor_name() to authenticated;
grant execute on function public.w9_is_mentor(uuid) to authenticated;

-- ---------------------------------------------------------------
-- 2) Payments: one row per payment you issue. Sessions point at the
--    payment that covered them. A session with no payment_id is unpaid.
--    Deleting a payment automatically makes its sessions unpaid again.
-- ---------------------------------------------------------------
create table if not exists public.mentor_payments (
  id uuid primary key default gen_random_uuid(),
  mentor_name text not null,
  amount numeric(10,2) not null default 0,
  hours numeric(6,2) not null default 0,
  paid_on date not null default current_date,
  method text,
  reference text,
  notes text,
  recorded_by uuid references public.users(id),
  recorded_by_name text,
  created_at timestamptz not null default now()
);

create index if not exists mentor_payments_mentor_idx
  on public.mentor_payments (mentor_name, paid_on desc);

alter table public.mentee_sessions
  add column if not exists payment_id uuid
  references public.mentor_payments(id) on delete set null;

create index if not exists mentee_sessions_payment_idx
  on public.mentee_sessions (payment_id);

alter table public.mentor_payments enable row level security;

do $$
declare pol record;
begin
  for pol in select policyname from pg_policies
             where schemaname = 'public' and tablename = 'mentor_payments' loop
    execute format('drop policy if exists %I on public.mentor_payments', pol.policyname);
  end loop;
end $$;

create policy "mentor_payments_staff_all" on public.mentor_payments
  for all to authenticated
  using (public.mp_is_staff())
  with check (public.mp_is_staff());

-- Mentors can see their own payments (read-only).
create policy "mentor_payments_own_select" on public.mentor_payments
  for select to authenticated
  using (mentor_name = public.mp_my_mentor_name());

-- ---------------------------------------------------------------
-- 3) Staff can add / edit hours for any mentor (on their behalf).
--    This adds to whatever policies mentee_sessions already has.
-- ---------------------------------------------------------------
drop policy if exists "mentee_sessions_staff_all" on public.mentee_sessions;
create policy "mentee_sessions_staff_all" on public.mentee_sessions
  for all to authenticated
  using (public.mp_is_staff())
  with check (public.mp_is_staff());

-- ---------------------------------------------------------------
-- 4) Protect paid hours: only admin/staff can mark a session paid,
--    and a paid session can't be edited or deleted by a mentor.
--    (Runs only for signed-in app users; SQL editor edits are not blocked.)
-- ---------------------------------------------------------------
create or replace function public.mentee_sessions_protect_paid()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.mp_is_staff() then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' then
    if new.payment_id is not null then
      raise exception 'Only an administrator can mark a session as paid.';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.payment_id is not null then
      raise exception 'This session has been paid and can no longer be changed.';
    end if;
    if new.payment_id is distinct from old.payment_id then
      raise exception 'Only an administrator can mark a session as paid.';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.payment_id is not null then
      raise exception 'This session has been paid and can no longer be deleted.';
    end if;
    return old;
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists mentee_sessions_protect_paid on public.mentee_sessions;
create trigger mentee_sessions_protect_paid
  before insert or update or delete on public.mentee_sessions
  for each row execute function public.mentee_sessions_protect_paid();

-- ---------------------------------------------------------------
-- 5) W-9: one current file per mentor, in a private bucket.
-- ---------------------------------------------------------------
create table if not exists public.mentor_w9 (
  mentor_id uuid primary key references public.mentors(id) on delete cascade,
  file_name text not null,
  file_path text not null,
  file_size bigint,
  mime_type text,
  uploaded_by uuid references public.users(id),
  uploaded_by_name text,
  uploaded_at timestamptz not null default now()
);

alter table public.mentor_w9 enable row level security;

do $$
declare pol record;
begin
  for pol in select policyname from pg_policies
             where schemaname = 'public' and tablename = 'mentor_w9' loop
    execute format('drop policy if exists %I on public.mentor_w9', pol.policyname);
  end loop;
end $$;

create policy "mentor_w9_select" on public.mentor_w9
  for select to authenticated
  using (public.mp_is_staff() or public.w9_is_mentor(mentor_id));

create policy "mentor_w9_insert" on public.mentor_w9
  for insert to authenticated
  with check (public.mp_is_staff() or public.w9_is_mentor(mentor_id));

create policy "mentor_w9_update" on public.mentor_w9
  for update to authenticated
  using (public.mp_is_staff() or public.w9_is_mentor(mentor_id))
  with check (public.mp_is_staff() or public.w9_is_mentor(mentor_id));

create policy "mentor_w9_delete" on public.mentor_w9
  for delete to authenticated
  using (public.mp_is_staff());

-- Private bucket: PDF or a photo/scan, 10 MB max.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'mentor-w9', 'mentor-w9', false, 10485760,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types,
      public = false;

-- Files are stored as  <mentor_id>/<unique-name>.
drop policy if exists "mentor_w9_storage_select" on storage.objects;
drop policy if exists "mentor_w9_storage_insert" on storage.objects;
drop policy if exists "mentor_w9_storage_delete" on storage.objects;

create policy "mentor_w9_storage_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'mentor-w9'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and (
      public.mp_is_staff()
      or public.w9_is_mentor(((storage.foldername(name))[1])::uuid)
    )
  );

create policy "mentor_w9_storage_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'mentor-w9'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and (
      public.mp_is_staff()
      or public.w9_is_mentor(((storage.foldername(name))[1])::uuid)
    )
  );

-- A mentor can remove the old file when replacing it; staff can remove any.
create policy "mentor_w9_storage_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'mentor-w9'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and (
      public.mp_is_staff()
      or public.w9_is_mentor(((storage.foldername(name))[1])::uuid)
    )
  );

-- ---------------------------------------------------------------
-- Check: should list the new objects.
-- ---------------------------------------------------------------
select
  (select count(*) from public.mentor_payments) as payments,
  (select count(*) from public.mentor_w9) as w9_files,
  exists (select 1 from information_schema.columns
          where table_name = 'mentee_sessions' and column_name = 'payment_id') as sessions_have_payment_id;
