-- Lock down account tables: users, profiles, participants, mentors, admin_notes.
--
-- Problem found: each of these had an "authenticated write" policy letting
-- ANY signed-in user insert, change or delete ANY row. The serious one:
-- anyone could set their own users.primary_role to 'admin' and then see
-- everything (clients, W-9s, payments). After this script:
--   users / profiles : everyone can still read (as before); you can only
--                      change your OWN row, and only admin/staff can change
--                      a role, status or email. New accounts can't be
--                      created as admin / staff / program manager.
--   participants     : only admin / staff / program manager can change them
--                      (sign-up can still create the person's own record).
--   mentors          : a mentor can create/edit their own profile row, but
--                      only admin/staff can change an hourly rate.
--   admin_notes      : only admin / staff / program manager can post.
--
-- Needs: lock_down_mentee_data.sql (ms_is_staff) and
--        mentor_payments_and_w9.sql (mp_is_staff) already run.
-- Reading is left open for now (a later step can narrow it).
-- Run once in the Supabase SQL editor. Test right after (see the checklist
-- in chat). To undo, run the ROLLBACK block at the bottom.

begin;

-- ---------------------------------------------------------------
-- 1) Triggers: block non-admins from changing privileged columns
-- ---------------------------------------------------------------
create or replace function public.users_protect_privileged()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- SQL editor / server (service role) edits and admin/staff pass through.
  if auth.uid() is null or public.mp_is_staff() then
    return new;
  end if;
  if new.primary_role is distinct from old.primary_role
     or new.secondary_role is distinct from old.secondary_role
     or new.status is distinct from old.status
     or lower(coalesce(new.email, '')) is distinct from lower(coalesce(old.email, '')) then
    raise exception 'Only an administrator can change a role, status or email.';
  end if;
  return new;
end;
$$;

drop trigger if exists users_protect_privileged on public.users;
create trigger users_protect_privileged
  before update on public.users
  for each row execute function public.users_protect_privileged();

create or replace function public.profiles_protect_privileged()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.mp_is_staff() then
    return new;
  end if;
  if new.primary_role is distinct from old.primary_role
     or lower(coalesce(new.email, '')) is distinct from lower(coalesce(old.email, '')) then
    raise exception 'Only an administrator can change a role or email.';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_privileged on public.profiles;
create trigger profiles_protect_privileged
  before update on public.profiles
  for each row execute function public.profiles_protect_privileged();

create or replace function public.mentors_protect_rate()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.mp_is_staff() then
    return new;
  end if;
  if new.hourly_rate is distinct from old.hourly_rate
     or lower(coalesce(new.email, '')) is distinct from lower(coalesce(old.email, '')) then
    raise exception 'Only an administrator can change the hourly rate or email.';
  end if;
  return new;
end;
$$;

drop trigger if exists mentors_protect_rate on public.mentors;
create trigger mentors_protect_rate
  before update on public.mentors
  for each row execute function public.mentors_protect_rate();

-- ---------------------------------------------------------------
-- 2) Replace the policies on the five tables
-- ---------------------------------------------------------------
do $$
declare pol record;
begin
  for pol in
    select tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('users', 'profiles', 'participants', 'mentors', 'admin_notes')
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

alter table public.users enable row level security;
alter table public.profiles enable row level security;
alter table public.participants enable row level security;
alter table public.mentors enable row level security;
alter table public.admin_notes enable row level security;

-- users ---------------------------------------------------------
create policy "users_read" on public.users
  for select to authenticated using (true);

create policy "users_insert_self" on public.users
  for insert to authenticated
  with check (
    public.mp_is_staff()
    or (id = auth.uid()
        and coalesce(primary_role, '') not in ('admin', 'staff', 'program_manager'))
  );

create policy "users_update" on public.users
  for update to authenticated
  using (id = auth.uid() or public.ms_is_staff())
  with check (id = auth.uid() or public.ms_is_staff());

create policy "users_delete_staff" on public.users
  for delete to authenticated using (public.mp_is_staff());

-- profiles ------------------------------------------------------
create policy "profiles_read" on public.profiles
  for select to authenticated using (true);

create policy "profiles_insert_self" on public.profiles
  for insert to authenticated
  with check (
    public.mp_is_staff()
    or (id = auth.uid()
        and coalesce(primary_role, '') not in ('admin', 'staff', 'program_manager'))
  );

create policy "profiles_update" on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.ms_is_staff())
  with check (id = auth.uid() or public.ms_is_staff());

create policy "profiles_delete_staff" on public.profiles
  for delete to authenticated using (public.mp_is_staff());

-- participants --------------------------------------------------
create policy "participants_read" on public.participants
  for select to authenticated using (true);

-- Sign-up creates the person's own record (no mentor assigned yet).
create policy "participants_insert" on public.participants
  for insert to authenticated
  with check (
    public.ms_is_staff()
    or (user_id = auth.uid() and mentor is null)
  );

create policy "participants_update_staff" on public.participants
  for update to authenticated
  using (public.ms_is_staff())
  with check (public.ms_is_staff());

create policy "participants_delete_staff" on public.participants
  for delete to authenticated using (public.ms_is_staff());

-- mentors -------------------------------------------------------
create policy "mentors_read" on public.mentors
  for select to authenticated using (true);

-- A mentor's profile row is matched to them by email.
create policy "mentors_insert" on public.mentors
  for insert to authenticated
  with check (
    public.ms_is_staff()
    or lower(email) = (select lower(u.email) from public.users u where u.id = auth.uid())
  );

create policy "mentors_update" on public.mentors
  for update to authenticated
  using (
    public.ms_is_staff()
    or lower(email) = (select lower(u.email) from public.users u where u.id = auth.uid())
  )
  with check (
    public.ms_is_staff()
    or lower(email) = (select lower(u.email) from public.users u where u.id = auth.uid())
  );

create policy "mentors_delete_staff" on public.mentors
  for delete to authenticated using (public.mp_is_staff());

-- admin_notes ---------------------------------------------------
create policy "admin_notes_read" on public.admin_notes
  for select to authenticated using (true);

create policy "admin_notes_write_staff" on public.admin_notes
  for all to authenticated
  using (public.ms_is_staff())
  with check (public.ms_is_staff());

commit;

-- ---------------------------------------------------------------
-- Check: you should see the new policy names only.
-- ---------------------------------------------------------------
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('users', 'profiles', 'participants', 'mentors', 'admin_notes')
order by tablename, policyname;

-- ---------------------------------------------------------------
-- ROLLBACK (only if something breaks and you need the old behaviour back):
--
-- do $$
-- declare t text;
-- begin
--   foreach t in array array['users','profiles','participants','mentors','admin_notes'] loop
--     execute format('drop policy if exists %I on public.%I', t || '_read', t);
--     execute format('create policy "authenticated read" on public.%I for select using (auth.role() = ''authenticated'')', t);
--     execute format('create policy "authenticated write" on public.%I for all using (auth.role() = ''authenticated'')', t);
--   end loop;
-- end $$;
-- ---------------------------------------------------------------
