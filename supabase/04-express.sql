-- Aplicar tras 03-cloud.sql. Se conservan las filas y las políticas de images.
begin;

alter table public.generations
  add column if not exists asset_id text,
  add column if not exists categoria text,
  add column if not exists params_key text,
  add column if not exists batch_id uuid;

create table if not exists public.backgrounds (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  asset_id text not null check (asset_id ~ '^user-[a-f0-9]{64}$'),
  name text not null,
  categoria text not null check (categoria in ('paisajes','texturas','urbano','cielos','comida','plantas')),
  primary key(owner_id,asset_id)
);

create table if not exists public.asset_history (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  filename text not null unique check (filename ~ '^[a-zA-Z0-9_-]+[.]png$'),
  asset_id text,
  categoria text,
  params_key text,
  batch_id uuid,
  registered boolean not null default false,
  created_at timestamptz not null default now(),
  unique (asset_id, params_key)
);
create index if not exists asset_history_owner_created on public.asset_history(owner_id,created_at desc,id);
-- Se conservan los nombres tras borrar los archivos. No se inventan datos de las fotos antiguas.
insert into public.asset_history(id,owner_id,filename,asset_id,categoria,params_key,batch_id,created_at,registered)
select id, owner_id, split_part(storage_path,'/',3), asset_id, categoria, params_key, batch_id, created_at,true
from public.generations where storage_path is not null on conflict (id) do nothing;

create table if not exists public.asset_usage (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  asset_id text not null,
  categoria text not null,
  name text not null,
  veces_usado bigint not null default 0 check (veces_usado >= 0),
  ultima_fecha timestamptz not null,
  primary key(owner_id,asset_id)
);

alter table public.asset_history enable row level security;
revoke all on public.asset_history from public, anon, authenticated;
grant select,insert on public.asset_history to authenticated;
grant update(registered) on public.asset_history to authenticated;
drop policy if exists "Confirmar reserva QR una vez" on public.asset_history;
create policy "Confirmar reserva QR una vez" on public.asset_history as restrictive for update to authenticated
  using (not registered) with check (registered);
drop policy if exists "Titular QR asset_history" on public.asset_history;
create policy "Titular QR asset_history" on public.asset_history for all to authenticated
  using (owner_id = (select auth.uid()) and exists(select from public.qr_owner where user_id = (select auth.uid())));

alter table public.asset_usage enable row level security;
revoke all on public.asset_usage from public, anon, authenticated;
grant select,insert,update on public.asset_usage to authenticated;
drop policy if exists "Titular QR asset_usage" on public.asset_usage;
create policy "Titular QR asset_usage" on public.asset_usage for all to authenticated
  using (owner_id = (select auth.uid()) and exists(select from public.qr_owner where user_id = (select auth.uid())));

alter table public.backgrounds enable row level security;
revoke all on public.backgrounds from public, anon, authenticated;
grant select,insert,update on public.backgrounds to authenticated;
drop policy if exists "Titular QR backgrounds" on public.backgrounds;
create policy "Titular QR backgrounds" on public.backgrounds for all to authenticated
  using (owner_id = (select auth.uid()) and exists(select from public.qr_owner where user_id = (select auth.uid())));

insert into storage.buckets (id,name,public) values ('backgrounds','backgrounds',false)
on conflict (id) do update set public=false;
drop policy if exists "Leer y guardar fondos QR" on storage.objects;
create policy "Leer y guardar fondos QR" on storage.objects for all to authenticated
  using (bucket_id='backgrounds' and owner_id=(select auth.uid()::text));
drop policy if exists "Bloquear fondos anónimos QR" on storage.objects;
create policy "Bloquear fondos anónimos QR" on storage.objects as restrictive for all to anon
  using (bucket_id <> 'backgrounds');
drop policy if exists "Limitar fondos QR al titular" on storage.objects;
create policy "Limitar fondos QR al titular" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'backgrounds' or (
    owner_id=(select auth.uid()::text) and name ~ ('^'||(select auth.uid()::text)||'/user-[a-f0-9]{64}[.]jpg$')
    and exists(select from public.qr_owner where user_id = (select auth.uid()))
  ));

-- Solo se contabilizan inserciones confirmadas. Los reintentos de upsert son actualizaciones.
create or replace function public.qr_register_generation() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare fname text := split_part(new.storage_path,'/',3);
begin
  if tg_op = 'UPDATE' then
    if row(new.id,new.owner_id,new.asset_id,new.categoria,new.params_key,new.batch_id,new.storage_path)
       is distinct from row(old.id,old.owner_id,old.asset_id,old.categoria,old.params_key,old.batch_id,old.storage_path) then
      raise exception 'No se puede cambiar la identidad de una generación';
    end if;
    return new;
  end if;
  if new.storage_path is null then return new; end if;
  if num_nonnulls(new.asset_id,new.categoria,new.params_key,new.batch_id) not in (0,4) then
    raise exception 'Faltan metadatos de la variante';
  end if;
  insert into public.asset_history(id,owner_id,filename,asset_id,categoria,params_key,batch_id,created_at)
  values(new.id,new.owner_id,fname,new.asset_id,new.categoria,new.params_key,new.batch_id,new.created_at)
  on conflict (id) do nothing;
  update public.asset_history h set registered=true
    where not registered and h.id=new.id and h.owner_id=new.owner_id and h.filename=fname
     and row(h.asset_id,h.categoria,h.params_key,h.batch_id) is not distinct from
         row(new.asset_id,new.categoria,new.params_key,new.batch_id);
  if not found then
    raise exception 'La reserva no coincide con la variante';
  end if;
  if new.asset_id is not null then
    insert into public.asset_usage as u(owner_id,asset_id,categoria,name,veces_usado,ultima_fecha)
    values(new.owner_id,new.asset_id,new.categoria,new.background_name,1,new.created_at)
    on conflict(owner_id,asset_id) do update set
      veces_usado=u.veces_usado+1, ultima_fecha=greatest(u.ultima_fecha,excluded.ultima_fecha),
      categoria=case when excluded.ultima_fecha >= u.ultima_fecha then excluded.categoria else u.categoria end,
      name=case when excluded.ultima_fecha >= u.ultima_fecha then excluded.name else u.name end;
  end if;
  return new;
end $$;
revoke execute on function public.qr_register_generation() from public, anon, authenticated;
drop trigger if exists qr_register_generation on public.generations;
create trigger qr_register_generation after insert or update on public.generations
for each row execute function public.qr_register_generation();
commit;
