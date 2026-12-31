begin;

-- Índice privado y acumulativo. Las portadas se cargan bajo demanda.
create table public.qr_covers (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  position bigint generated always as identity unique,
  state text not null default 'available' check (state in ('available','selected','trash','removed'))
);

create index qr_covers_owner_position on public.qr_covers (owner_id, position);
alter table public.qr_covers enable row level security;
revoke all on public.qr_covers from public, anon, authenticated;
grant select, insert (id), update (state) on public.qr_covers to authenticated;

create policy "Consultar mis portadas" on public.qr_covers
  for select to authenticated
  using (owner_id = (select auth.uid()) and exists (
    select 1 from public.qr_owner where user_id = (select auth.uid())
  ));

create policy "Incorporar portadas del titular" on public.qr_covers
  for insert to authenticated
  with check (owner_id = (select auth.uid()) and exists (
    select 1 from public.qr_owner where user_id = (select auth.uid())
  ));

-- Conservar la baja impide que la sincronización reimporte una portada descartada.
create policy "Elegir o retirar mis portadas" on public.qr_covers
  for update to authenticated
  using (owner_id = (select auth.uid()) and state <> 'removed' and exists (
    select 1 from public.qr_owner where user_id = (select auth.uid())
  ))
  with check (owner_id = (select auth.uid()) and exists (
    select 1 from public.qr_owner where user_id = (select auth.uid())
  ));

commit;
