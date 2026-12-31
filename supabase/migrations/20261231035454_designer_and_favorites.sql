begin;

-- Las favoritas son un subconjunto de las elegidas. También se respeta en clientes antiguos.
alter table public.qr_covers add column favorite boolean not null default false,
  add constraint qr_favorite_selected check (not favorite or state='selected');
grant update (favorite) on public.qr_covers to authenticated;

create function public.qr_clear_favorite() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.state <> 'selected' then new.favorite := false; end if;
  return new;
end $$;
revoke execute on function public.qr_clear_favorite() from public, anon, authenticated;
create trigger qr_clear_favorite before update of state on public.qr_covers
for each row execute function public.qr_clear_favorite();

-- El nombre y el enlace permanecen en el dispositivo. Solo viaja su identificador SHA-256.
alter table public.generations
  add column qr_link text,
  add column qr_style text,
  add column qr_colors jsonb,
  add column qr_readability text,
  add constraint qr_design_complete check (
    num_nonnulls(qr_link,qr_style,qr_colors,qr_readability) in (0,4)
    and qr_link ~ '^[0-9a-f]{64}$'
    and qr_style in ('classic','rounded','dots','diamond','gradient','combo')
    and qr_readability in ('ok','risky') and jsonb_typeof(qr_colors)='object'
  );

create table public.qr_styles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  enlace_asociado text not null check (enlace_asociado ~ '^[a-f0-9]{64}$'),
  estilo text not null check (estilo in ('classic','rounded','dots','diamond','gradient','combo')),
  params_color jsonb not null check (jsonb_typeof(params_color)='object'),
  veces_usado integer not null check (veces_usado >= 0),
  legibles integer not null check (legibles between 0 and veces_usado),
  vivas integer not null check (vivas between 0 and veces_usado),
  ultima_fecha timestamptz not null,
  readability text not null check (readability in ('ok','risky')),
  unique(owner_id,enlace_asociado,estilo)
);
alter table public.qr_styles enable row level security;
revoke all on public.qr_styles from public, anon, authenticated;
grant select,insert,update on public.qr_styles to authenticated;
create policy "Solo el titular puede gestionar sus estilos" on public.qr_styles
  for all to authenticated
  using (owner_id=(select auth.uid()) and exists (
    select 1 from public.qr_owner where user_id=(select auth.uid())
  ))
  with check (owner_id=(select auth.uid()) and exists (
    select 1 from public.qr_owner where user_id=(select auth.uid())
  ));

-- Un reintento del mismo PNG no cuenta como un uso nuevo. Borrarlo solo resta una imagen viva.
create function public.qr_register_style() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if row(new.qr_link,new.qr_style,new.qr_colors,new.qr_readability)
        is distinct from row(old.qr_link,old.qr_style,old.qr_colors,old.qr_readability) then
      raise exception 'No se puede cambiar el estilo de una imagen guardada';
    end if;
  elsif tg_op='DELETE' then
    if old.qr_style is not null then
      update public.qr_styles set vivas=greatest(0,vivas-1)
        where owner_id=old.owner_id and enlace_asociado=old.qr_link and estilo=old.qr_style;
    end if;
  elsif new.qr_style is not null then
    insert into public.qr_styles as s
      (owner_id,enlace_asociado,estilo,params_color,veces_usado,legibles,vivas,ultima_fecha,readability)
    values (new.owner_id,new.qr_link,new.qr_style,new.qr_colors,1,new.scan_ok::integer,1,new.created_at,new.qr_readability)
    on conflict (owner_id,enlace_asociado,estilo) do update set
      veces_usado=s.veces_usado+1, legibles=s.legibles+excluded.legibles, vivas=s.vivas+1,
      ultima_fecha=greatest(s.ultima_fecha,excluded.ultima_fecha),
      params_color=case when excluded.ultima_fecha>=s.ultima_fecha then excluded.params_color else s.params_color end,
      readability=case when excluded.ultima_fecha>=s.ultima_fecha then excluded.readability else s.readability end;
  end if;
  return null;
end $$;
revoke execute on function public.qr_register_style() from public, anon, authenticated;
create trigger qr_register_style after insert or update of qr_link,qr_style,qr_colors,qr_readability or delete
  on public.generations for each row execute function public.qr_register_style();

commit;
