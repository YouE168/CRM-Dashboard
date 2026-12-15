-- Lock down mentee_sessions, mentee_notes and mentee_goals.
--
-- Problem found: these three tables had policies that let ANY signed-in
-- user read, change and delete EVERYONE's sessions, notes and goals
-- ("authenticated read" / "authenticated write"). After this script:
--   * admin / staff / program manager : everything (as before)
--   * a mentor                        : only their own mentees' data
--   * a mentee / entrepreneur         : only their own data (read-only for
--                                       sessions and mentor notes; they can
--                                       still add and edit their own goals)
--
-- Run once in the Supabase SQL editor. Test as admin, as a mentor and as a
-- mentee right after. To undo, run the ROLLBACK block at the bottom.

begin;

-- ---------------------------------------------------------------
-- 1) Helper functions (SECURITY DEFINER so policies never recurse)
-- ---------------------------------------------------------------
create or replace function public.ms_is_staff()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.users u
    where u.id = auth.uid()
      and u.primary_role in ('admin', 'staff', 'program_manager')
  );
$$;

-- Does this name belong to the signed-in user? Matches their account name
-- or their mentors-roster name (ignores case and extra spaces).
create or replace function public.ms_is_me(nm text)
returns boolean
language sql stable security definer set search_path = public as $$
  select nm is not null and exists (
    select 1
    from public.users u
    where u.id = auth.uid()
      and (
        lower(btrim(nm)) = lower(btrim(coalesce(u.name, '')))
        or lower(btrim(nm)) = lower(btrim(coalesce(public.mp_my_mentor_name(), '')))
      )
  );
$$;

-- The signed-in user is the mentor assigned to this participant.
create or replace function public.ms_is_mentor_of(pid uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select pid is not null and exists (
    select 1 from public.participants p
    where p.id = pid and public.ms_is_me(p.mentor)
  );
$$;

-- The signed-in user IS this participant (mentee / entrepreneur).
create or replace function public.ms_is_mentee(pid uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select pid is not null and exists (
    select 1
    from public.participants p
    join public.users u on u.id = auth.uid()
    where p.id = pid
      and (p.user_id = auth.uid() or lower(p.email) = lower(u.email))
  );
$$;

revoke all on function public.ms_is_staff() from public, anon;
revoke all on function public.ms_is_me(text) from public, anon;
revoke all on function public.ms_is_mentor_of(uuid) from public, anon;
revoke all on function public.ms_is_mentee(uuid) from public, anon;
grant execute on function public.ms_is_staff() to authenticated;
grant execute on function public.ms_is_me(text) to authenticated;
grant execute on function public.ms_is_mentor_of(uuid) to authenticated;
grant execute on function public.ms_is_mentee(uuid) to authenticated;

-- ---------------------------------------------------------------
-- 2) Remove every existing policy on the three tables
-- ---------------------------------------------------------------
do $$
declare pol record;
begin
  for pol in
    select tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('mentee_sessions', 'mentee_notes', 'mentee_goals')
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

alter table public.mentee_sessions enable row level security;
alter table public.mentee_notes enable row level security;
alter table public.mentee_goals enable row level security;

-- ---------------------------------------------------------------
-- 3) mentee_sessions
-- ---------------------------------------------------------------
create policy "mentee_sessions_staff_all" on public.mentee_sessions
  for all to authenticated
  using (public.ms_is_staff())
  with check (public.ms_is_staff());

create policy "mentee_sessions_select" on public.mentee_sessions
  for select to authenticated
  using (
    public.ms_is_me(mentor_name)
    or public.ms_is_mentor_of(participant_id)
    or public.ms_is_mentee(participant_id)
  );

create policy "mentee_sessions_mentor_insert" on public.mentee_sessions
  for insert to authenticated
  with check (
    public.ms_is_me(mentor_name)
    and (participant_id is null or public.ms_is_mentor_of(participant_id))
  );

create policy "mentee_sessions_mentor_update" on public.mentee_sessions
  for update to authenticated
  using (public.ms_is_me(mentor_name))
  with check (public.ms_is_me(mentor_name));

create policy "mentee_sessions_mentor_delete" on public.mentee_sessions
  for delete to authenticated
  using (public.ms_is_me(mentor_name));

-- ---------------------------------------------------------------
-- 4) mentee_notes  (notes the mentor leaves for / about a mentee)
-- ---------------------------------------------------------------
create policy "mentee_notes_staff_all" on public.mentee_notes
  for all to authenticated
  using (public.ms_is_staff())
  with check (public.ms_is_staff());

create policy "mentee_notes_select" on public.mentee_notes
  for select to authenticated
  using (
    public.ms_is_mentor_of(participant_id)
    or public.ms_is_mentee(participant_id)
  );

create policy "mentee_notes_mentor_write" on public.mentee_notes
  for all to authenticated
  using (public.ms_is_mentor_of(participant_id))
  with check (public.ms_is_mentor_of(participant_id));

-- ---------------------------------------------------------------
-- 5) mentee_goals  (mentor and mentee both manage goals)
-- ---------------------------------------------------------------
create policy "mentee_goals_staff_all" on public.mentee_goals
  for all to authenticated
  using (public.ms_is_staff())
  with check (public.ms_is_staff());

create policy "mentee_goals_mentor_all" on public.mentee_goals
  for all to authenticated
  using (public.ms_is_mentor_of(participant_id))
  with check (public.ms_is_mentor_of(participant_id));

create policy "mentee_goals_own_all" on public.mentee_goals
  for all to authenticated
  using (public.ms_is_mentee(participant_id))
  with check (public.ms_is_mentee(participant_id));

commit;

-- ---------------------------------------------------------------
-- Check: the three tables should now show only the policies above.
-- ---------------------------------------------------------------
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('mentee_sessions', 'mentee_notes', 'mentee_goals')
order by tablename, policyname;

-- ---------------------------------------------------------------
-- Other tables with the same problem? Lists every policy that allows any
-- signed-in user (send me this result):
--
-- select tablename, policyname, cmd
-- from pg_policies
-- where schemaname = 'public'
--   and qual = '(auth.role() = ''authenticated''::text)'
-- order by tablename, policyname;
-- ---------------------------------------------------------------

-- ---------------------------------------------------------------
-- ROLLBACK (only if something breaks and you need the old behaviour back):
--
-- do $$
-- declare t text;
-- begin
--   foreach t in array array['mentee_sessions','mentee_notes','mentee_goals'] loop
--     execute format('create policy "authenticated read" on public.%I for select using (auth.role() = ''authenticated'')', t);
--     execute format('create policy "authenticated write" on public.%I for all using (auth.role() = ''authenticated'')', t);
--   end loop;
-- end $$;
-- ---------------------------------------------------------------
