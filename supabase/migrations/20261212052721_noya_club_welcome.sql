create table public.noya_club_welcome (
 student_id uuid primary key references public.students(id) on delete cascade,
 position_seconds integer not null default 0 check (position_seconds >= 0),
 sampled_at timestamptz not null default clock_timestamp(),
 completed_at timestamptz
);

alter table public.noya_club_welcome enable row level security;
revoke all on public.noya_club_welcome from public, anon, authenticated, service_role;
grant select, insert, update on public.noya_club_welcome to service_role;

create function public.noya_club_welcome_status(p_telegram_id bigint, p_start timestamptz)
returns table(student_id uuid, position_seconds integer, completed boolean)
language sql stable set search_path = '' as $$
 select s.id, coalesce(w.position_seconds, 0), w.completed_at is not null
 from public.students s
 left join public.noya_club_welcome w on w.student_id = s.id
 where s.telegram_id = p_telegram_id
   and not exists (select 1 from public.admins a where a.telegram_id = p_telegram_id)
   and (select min(p.paid_at) from public.noya_confirmed_club_payments_v p where p.student_id = s.id) >= p_start
   and exists (
     select 1 from public.club_subscriptions sub
     where sub.student_id = s.id and sub.status = 'active' and sub.gift_campaign_id is null
       and sub.price > 0 and sub.start_date <= now() and sub.end_date > now()
   );
$$;

create function public.noya_club_welcome_progress(p_student uuid, p_position integer, p_ended boolean)
returns table(position_seconds integer, completed boolean)
language plpgsql set search_path = '' as $$
declare
 progress public.noya_club_welcome;
 sampled timestamptz;
begin
 insert into public.noya_club_welcome(student_id) values (p_student) on conflict do nothing;
 select * into strict progress from public.noya_club_welcome w where w.student_id = p_student for update;
 sampled := clock_timestamp();

 if progress.completed_at is null and p_position between progress.position_seconds and 209
    and p_position - progress.position_seconds <= 10
    and p_position - progress.position_seconds <= ceil(2 * extract(epoch from sampled - progress.sampled_at)) then
   update public.noya_club_welcome w
   set position_seconds = p_position,
       sampled_at = case when p_position > w.position_seconds then sampled else w.sampled_at end,
       completed_at = case when p_ended and p_position = 209 then sampled else null end
   where w.student_id = p_student
   returning * into progress;
 end if;

 return query select progress.position_seconds, progress.completed_at is not null;
end;
$$;

revoke execute on function public.noya_club_welcome_status(bigint, timestamptz) from public, anon, authenticated;
revoke execute on function public.noya_club_welcome_progress(uuid, integer, boolean) from public, anon, authenticated;
grant execute on function public.noya_club_welcome_status(bigint, timestamptz) to service_role;
grant execute on function public.noya_club_welcome_progress(uuid, integer, boolean) to service_role;
