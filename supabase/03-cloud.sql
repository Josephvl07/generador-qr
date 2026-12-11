-- Ejecutar después de 01-owner.sql y 02-generations.sql en el editor SQL de Supabase.
-- Las operaciones sobre los archivos se hacen mediante la API de Storage.
begin;

alter table public.generations
  add column if not exists owner_id uuid references auth.users(id) on delete cascade;

-- La fase anterior admitía un único propietario. No reasignar rutas de otra cuenta.
update public.generations as g
set owner_id = q.user_id
from public.qr_owner as q
where g.owner_id is null
  and (g.storage_path is null or split_part(g.storage_path, '/', 1) = q.user_id::text);

do $$
begin
  if exists (select from public.generations where owner_id is null) then
    raise exception 'Revisa qr_owner y las rutas de las generaciones sin propietario antes de continuar.';
  end if;
  if not exists (
    select from pg_class
    where oid = 'storage.objects'::regclass and relrowsecurity
  ) then
    raise exception 'Storage debe tener RLS habilitado en storage.objects.';
  end if;
end
$$;

alter table public.generations
  alter column owner_id set default auth.uid(),
  alter column owner_id set not null;
alter table public.generations enable row level security;
revoke all on public.generations from public, anon, authenticated;
grant select, insert, update, delete on public.generations to authenticated;

create index if not exists generations_owner_created_idx
  on public.generations (owner_id, created_at desc, id desc);
create index if not exists generations_owner_level_created_idx
  on public.generations (owner_id, level, created_at desc, id desc);

drop policy if exists "Solo el propietario" on public.generations;
drop policy if exists "QR acceso a generaciones" on public.generations;
drop policy if exists "QR limitar generaciones al titular" on public.generations;

create policy "QR acceso a generaciones" on public.generations
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- Las políticas restrictivas se combinan con AND incluso si ya hay reglas permisivas.
-- Las filas antiguas con ruta nula se pueden consultar. Las nuevas requieren un PNG.
create policy "QR limitar generaciones al titular" on public.generations
  as restrictive for all to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (select from public.qr_owner where user_id = (select auth.uid()))
  )
  with check (
    owner_id = (select auth.uid())
    and exists (select from public.qr_owner where user_id = (select auth.uid()))
    and storage_path is not null
    and storage_path ~ ('^' || owner_id::text || '/[0-9]{4}-(0[1-9]|1[0-2])/[a-zA-Z0-9_-]+[.]png$')
  );

insert into storage.buckets (id, name, public)
values ('images', 'images', false)
on conflict (id) do update set public = false;

drop policy if exists "QR acceso a images" on storage.objects;
drop policy if exists "QR bloquear acceso anónimo a images" on storage.objects;
drop policy if exists "QR limitar images al titular" on storage.objects;

-- Supabase asigna owner_id como texto al crear el objeto con el JWT del usuario.
create policy "QR acceso a images" on storage.objects
  for all to authenticated
  using (bucket_id = 'images' and owner_id = (select auth.uid()::text))
  with check (bucket_id = 'images' and owner_id = (select auth.uid()::text));

create policy "QR bloquear acceso anónimo a images" on storage.objects
  as restrictive for all to anon
  using (bucket_id <> 'images')
  with check (bucket_id <> 'images');

-- Para FOR ALL, PostgreSQL reutiliza USING en WITH CHECK cuando se omite este último.
-- Solo se aceptan los originales y las miniaturas bajo la carpeta del titular.
create policy "QR limitar images al titular" on storage.objects
  as restrictive for all to authenticated
  using (
    bucket_id <> 'images' or (
      owner_id = (select auth.uid()::text)
      and exists (select from public.qr_owner where user_id = (select auth.uid()))
      and name ~ ('^' || (select auth.uid()::text) ||
        '/[0-9]{4}-(0[1-9]|1[0-2])/([a-zA-Z0-9_-]+[.]png|miniaturas/[a-zA-Z0-9_-]+[.]jpg)$')
    )
  );

commit;
