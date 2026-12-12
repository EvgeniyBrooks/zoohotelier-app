create view public.noya_verified_club_subscriptions with (security_invoker=true) as
select c.* from public.club_subscriptions c
where (c.gift_campaign_id is null and c.price>0 and c.end_date is not null and c.start_date is not null
 and exists(select 1 from public.noya_confirmed_club_payments_v p where p.student_id=c.student_id and p.product_id='noya:'||c.prodamus_subscription_id))
or (c.id='561dbe01-cacb-4922-89df-8cb5cba020eb' and c.student_id='1eb74581-1e25-4f1d-a35a-4dd21c587d0c' and c.gift_campaign_id is not null and c.price=0 and c.end_date is null);
revoke all on public.noya_verified_club_subscriptions from public,anon,authenticated;
grant select on public.noya_verified_club_subscriptions to service_role;
create table public.noya_group_members(
 chat_id bigint not null check(chat_id in (-1005684126324,-1005973812390)),
 telegram_id bigint not null check(telegram_id>0),
 status text not null check(status in ('member','removing','removed')),
 event_at timestamptz not null default now(), primary key(chat_id,telegram_id));
alter table public.noya_group_members enable row level security;
revoke all on public.noya_group_members from public,anon,authenticated;
grant select,insert,update on public.noya_group_members to service_role;
notify pgrst,'reload schema';
