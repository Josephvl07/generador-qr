-- Ejecutar en el editor SQL de Supabase, con el registro público ya desactivado.
begin;

create table if not exists public.qr_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references auth.users(id) on delete cascade
);

alter table public.qr_owner enable row level security;
revoke all on public.qr_owner from public, anon, authenticated;
grant select on public.qr_owner to authenticated;

drop policy if exists "Ver solo mi autorización" on public.qr_owner;
create policy "Ver solo mi autorización" on public.qr_owner
  for select to authenticated
  using (user_id = (select auth.uid()));

commit;
