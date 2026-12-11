-- Aplicar después de 01-owner.sql. En la fase 3 los datos permanecen en IndexedDB.
begin;

create table if not exists public.generations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  background_name text not null,
  level text not null check (level in ('Conservador', 'Medio', 'Agresivo')),
  scan_ok boolean not null,
  low_diversity boolean not null,
  min_hamming_distance smallint check (min_hamming_distance between 0 and 64),
  storage_path text unique,
  width integer not null check (width = 1080),
  height integer not null check (height in (1080, 1920)),
  seed bigint not null check (seed between 0 and 4294967295),
  constraint valid_diversity check (low_diversity = coalesce(min_hamming_distance < 10, false))
);

create index if not exists generations_created_at_idx on public.generations (created_at desc);
alter table public.generations enable row level security;
revoke all on public.generations from public, anon, authenticated;
grant select, insert, update, delete on public.generations to authenticated;
drop policy if exists "Solo el propietario" on public.generations;
create policy "Solo el propietario" on public.generations for all to authenticated
  using (exists (select 1 from public.qr_owner where user_id = (select auth.uid())))
  with check (exists (select 1 from public.qr_owner where user_id = (select auth.uid())));

commit;
