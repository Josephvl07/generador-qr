-- Los lotes anteriores conservaron únicamente la composición final.
alter table public.generations
  drop constraint generations_level_check,
  add constraint generations_level_check check (level in ('Conservador','Medio','Agresivo','Extreme')),
  add column qr_legacy boolean not null default true;
alter table public.generations alter column qr_legacy set default false;

create table public.qr_imports (
  owner_id uuid not null references auth.users(id) on delete cascade,
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  name text not null check (char_length(btrim(name)) between 1 and 255),
  created_at timestamptz not null default now(),
  primary key (owner_id, digest)
);
alter table public.qr_imports enable row level security;
revoke all on table public.qr_imports from public, anon, authenticated;
grant select, insert, update(name) on table public.qr_imports to authenticated;

create policy "Mis QR privados" on public.qr_imports for all to authenticated
  using (owner_id = (select auth.uid()) and
    exists (select 1 from public.qr_owner where user_id = (select auth.uid())))
  with check (owner_id = (select auth.uid()) and
    exists (select 1 from public.qr_owner where user_id = (select auth.uid())));

insert into storage.buckets(id, name, public, allowed_mime_types)
  values ('qr-imports', 'qr-imports', false, array['image/png']);

-- La carga de un mismo PNG es idempotente. El cliente nunca reemplaza originales.
create policy "Subir originales QR" on storage.objects for insert to authenticated
  with check (bucket_id = 'qr-imports' and owner_id = (select auth.uid()::text));
create policy "Leer originales QR" on storage.objects for select to authenticated
  using (bucket_id = 'qr-imports' and owner_id = (select auth.uid()::text));
create policy "Restringir archivos QR al titular" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'qr-imports' or (
    owner_id = (select auth.uid()::text)
    and name ~ ('^' || (select auth.uid()::text) || '/[a-f0-9]{64}[.]png$')
    and exists (select 1 from public.qr_owner where user_id = (select auth.uid()))
  ));
create policy "Cerrar originales QR a visitantes" on storage.objects as restrictive for all to anon
  using (bucket_id <> 'qr-imports');
