create table public.noya_club_sales (
 id boolean primary key default true check (id),
 is_open boolean not null default false
);
alter table public.noya_club_sales enable row level security;
revoke all on public.noya_club_sales from public, anon, authenticated;
grant select, update on public.noya_club_sales to service_role;
insert into public.noya_club_sales (id) values (true);
