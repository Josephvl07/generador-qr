-- Ejecutar después de 04-express.sql. Solo se expone la función de la cola.
begin;

create schema if not exists qr_private;
revoke all on schema qr_private from public, anon;
grant usage on schema qr_private to authenticated;

-- La reserva se elimina al borrar el PNG. El consumo se conserva para no falsear
-- la gráfica o volver a recomendar un fondo después de borrar una imagen usada.
create table qr_private.publication_queue (
  generation_id uuid primary key references public.generations(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  position smallint not null check (position between 1 and 50),
  reserved_at timestamptz not null,
  expires_at timestamptz not null,
  filename text not null unique check (filename ~ '^session-[0-9]+-[0-9]{2}[.]png$'),
  unique (owner_id,session_id,position),
  check (expires_at = reserved_at + interval '24 hours')
);
create index publication_expiry on qr_private.publication_queue(owner_id,expires_at);

create table qr_private.publication_history (
  generation_id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  ordinal bigint generated always as identity,
  consumed_at timestamptz not null,
  label text check (char_length(label) between 1 and 80),
  background_name text not null,
  categoria text not null,
  asset_id text not null,
  level text not null,
  session_id uuid
);
create index publication_recent on qr_private.publication_history(owner_id,ordinal desc);
create index publication_daily on qr_private.publication_history(owner_id,consumed_at);
create index publication_level on qr_private.publication_history(owner_id,level,ordinal desc);

alter table qr_private.publication_queue enable row level security;
alter table qr_private.publication_history enable row level security;
revoke all on qr_private.publication_queue, qr_private.publication_history from public, anon, authenticated;
grant select, insert, delete on qr_private.publication_queue to authenticated;
grant select, insert on qr_private.publication_history to authenticated;
create policy "Reservas privadas del titular" on qr_private.publication_queue for all to authenticated
  using (owner_id = (select auth.uid()) and exists(select from public.qr_owner where user_id = (select auth.uid())))
  with check (owner_id = (select auth.uid()) and exists(select from public.qr_owner where user_id = (select auth.uid()))
    and exists(select from public.generations g where g.id=generation_id and g.owner_id=(select auth.uid())));
create policy "Consumos privados del titular" on qr_private.publication_history for all to authenticated
  using (owner_id = (select auth.uid()) and exists(select from public.qr_owner where user_id = (select auth.uid())))
  with check (owner_id = (select auth.uid()) and exists(select from public.qr_owner where user_id = (select auth.uid()))
    and exists(select from public.generations g where g.id=generation_id and g.owner_id=(select auth.uid())));

-- Las variantes anteriores a Express no tienen clasificación ni identificador de foto.
create view qr_private.unused with (security_invoker=true) as
  select g as item, g.id, g.owner_id, g.created_at, g.level,
    coalesce(g.categoria,'manual') as category,
    coalesce(g.asset_id,'legacy-'||g.background_name) as asset,
    q.session_id, q.position, q.reserved_at, q.expires_at, q.filename
  from public.generations g
  left join qr_private.publication_queue q on q.generation_id=g.id and q.owner_id=g.owner_id
  where g.storage_path is not null and not exists (
    select from qr_private.publication_history h where h.generation_id=g.id and h.owner_id=g.owner_id
  );
revoke all on qr_private.unused from public, anon;
grant select on qr_private.unused to authenticated;

-- El ensayo de una sesión incluye cada elección en las dos ventanas móviles.
-- Los niveles todavía sin usar empatan entre sí. La fecha y el UUID resuelven empates FIFO.
create function qr_private.plan(p_owner uuid, p_size integer, p_at timestamptz, p_complete boolean default false)
returns uuid[] language plpgsql stable security invoker set search_path='' as $$
declare
  cats text[];
  photos text[];
  levels text[];
  ids uuid[] := '{}';
  best uuid[] := '{}';
  skipped jsonb := '{}';
  depth int;
  skip_key text;
  pick record;
begin
  select array(select categoria from qr_private.publication_history where owner_id=p_owner order by ordinal desc limit 3),
         array(select asset_id from qr_private.publication_history where owner_id=p_owner order by ordinal desc limit 5),
         array(select level from qr_private.publication_history where owner_id=p_owner group by level order by max(ordinal) desc)
    into cats,photos,levels;
  -- Para una sesión, probar alternativas en el mismo orden de preferencia si
  -- una elección deja al resto sin salida. Limitar el trabajo por petición.
  for attempt in 1..(p_size+160) loop
    depth := cardinality(ids)+1;
    select u.id,u.category,u.asset,u.level into pick
      from qr_private.unused u
      where u.owner_id=p_owner and (u.expires_at is null or u.expires_at<=p_at)
        and u.id <> all(ids) and u.category <> all(cats[1:3]) and u.asset <> all(photos[1:5])
        and not (coalesce(skipped->(depth::text),'{}') ? (u.category||'/'||u.asset))
      order by coalesce(array_position(levels,u.level),100) desc,u.created_at,u.id limit 1;
    if not found then
      exit when not p_complete or depth=1;
      if skipped='{}' and not (
        select count(*)>=p_size and count(distinct u.category)>=least(4,p_size)
          and count(distinct u.asset)>=least(6,p_size)
        from qr_private.unused u where u.owner_id=p_owner and (u.expires_at is null or u.expires_at<=p_at)
      ) then exit; end if;
      -- Variantes del mismo fondo y categoría tienen las mismas restricciones.
      skip_key := (depth-1)::text;
      skipped := jsonb_set(skipped-(depth::text),array[skip_key],
        coalesce(skipped->skip_key,'{}') || jsonb_build_object(cats[1]||'/'||photos[1],true));
      ids := trim_array(ids,1);
      cats := cats[2:];
      photos := photos[2:];
      levels := levels[2:];
      continue;
    end if;
    ids := array_append(ids,pick.id);
    if cardinality(ids)>cardinality(best) then best := ids; end if;
    exit when depth=p_size;
    cats := array_prepend(pick.category,cats);
    photos := array_prepend(pick.asset,photos);
    levels := array_prepend(pick.level,levels);
  end loop;
  return best;
end $$;

-- También se comprueba al consumir por si se intercaló otra sesión.
create function qr_private.eligible(p_owner uuid, p_category text, p_asset text)
returns boolean language sql stable security invoker set search_path='' as $$
  select not exists (
    select from (
      select categoria,asset_id,row_number() over(order by ordinal desc) as n
      from qr_private.publication_history where owner_id=p_owner order by ordinal desc limit 5
    ) r where (r.n<=3 and r.categoria=p_category) or r.asset_id=p_asset
  )
$$;
revoke all on function qr_private.plan(uuid,integer,timestamptz,boolean), qr_private.eligible(uuid,text,text) from public, anon;
grant execute on function qr_private.plan(uuid,integer,timestamptz,boolean), qr_private.eligible(uuid,text,text) to authenticated;

create function public.qr_publication_queue(
  p_action text default 'status', p_count integer default 10, p_variant uuid default null,
  p_label text default null, p_session uuid default null, p_expected uuid[] default null, p_zone text default 'UTC'
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  who uuid := auth.uid();
  at_time timestamptz;
  today_local date;
  chosen uuid[];
  candidate qr_private.unused%rowtype;
  output jsonb;
  calendar jsonb;
  reservations jsonb;
  recent jsonb;
  available_count int;
  reserved_count int;
  stamp bigint;
begin
  if who is null or not exists (select from public.qr_owner where user_id=who) then
    raise insufficient_privilege using message='Acceso privado.';
  end if;
  if p_action is null or p_action not in ('status','plan','reserve','consume') or
    p_count is null or p_count not between 1 and 50 or p_zone is null or length(p_zone)>80 then
    raise exception 'Solicitud de cola inválida.';
  end if;

  -- La comprobación y la escritura son indivisibles entre móvil y escritorio.
  perform pg_advisory_xact_lock(hashtextextended('qr-queue:'||who::text,0));
  at_time := clock_timestamp();
  today_local := (at_time at time zone p_zone)::date;
  if p_action in ('consume','reserve') then
    delete from qr_private.publication_queue where owner_id=who and expires_at<=at_time;
  end if;

  if p_action in ('plan','reserve') then
    chosen := qr_private.plan(who,p_count,at_time,true);
    if p_action='plan' then
      select coalesce(jsonb_agg(to_jsonb(g) order by array_position(chosen,g.id)),'[]') into output
        from public.generations g where g.owner_id=who and g.id=any(chosen);
      return jsonb_build_object('plan',output);
    end if;
    if p_session is null or cardinality(chosen)<>p_count or chosen is distinct from p_expected
       or exists(select from qr_private.publication_queue where owner_id=who and session_id=p_session)
       or exists(select from qr_private.publication_history where owner_id=who and session_id=p_session) then
      raise exception 'La selección ya no está disponible.';
    end if;
    select greatest(floor(extract(epoch from at_time)*1000)::bigint,
      max(split_part(filename,'-',2)::bigint)+1) into stamp
      from qr_private.publication_queue where owner_id=who;
    insert into qr_private.publication_queue(generation_id,owner_id,session_id,position,reserved_at,expires_at,filename)
      select id,who,p_session,idx,at_time,at_time+interval '24 hours',
        'session-'||stamp::text||'-'||lpad(idx::text,2,'0')||'.png'
      from unnest(chosen) with ordinality as t(id,idx);

  elsif p_action='consume' then
    perform 1 from public.generations where owner_id=who and id=p_variant for key share;
    select * into candidate from qr_private.unused where owner_id=who and id=p_variant;
    if not found or candidate.session_id is distinct from p_session or char_length(btrim(p_label))>80 then
      raise exception 'Variante no disponible.';
    end if;
    if p_session is null then
      if qr_private.plan(who,1,at_time) is distinct from array[p_variant] then
        raise exception 'La recomendación ha cambiado.';
      end if;
    elsif exists(select from qr_private.publication_queue
        where owner_id=who and session_id=p_session and position<candidate.position)
        or not qr_private.eligible(who,candidate.category,candidate.asset) then
      raise exception 'La reserva no cumple el orden de consumo.';
    end if;
    insert into qr_private.publication_history(generation_id,owner_id,consumed_at,label,
      background_name,categoria,asset_id,level,session_id)
    values (candidate.id,who,at_time,nullif(btrim(p_label),''),(candidate.item).background_name,
      candidate.category,candidate.asset,candidate.level,p_session);
    delete from qr_private.publication_queue where owner_id=who and generation_id=p_variant;
  end if;

  select count(*) filter(where expires_at is null or expires_at<=at_time),
         count(*) filter(where expires_at>at_time)
    into available_count,reserved_count
    from qr_private.unused where owner_id=who;
  chosen := qr_private.plan(who,5,at_time);
  select coalesce(jsonb_agg(to_jsonb(g) order by array_position(chosen,g.id)),'[]') into output
    from public.generations g where g.owner_id=who and g.id=any(chosen);

  select coalesce(jsonb_agg(jsonb_build_object('id',r.session_id,'created_at',r.started,
    'expires_at',r.ends,'items',r.items) order by r.started desc),'[]') into reservations
  from (
    select s.session_id,min(s.reserved_at) as started,min(s.expires_at) as ends,
      jsonb_agg(jsonb_build_object('row',s.item,'index',s.position,'filename',s.filename,
        'eligible',s.n=1 and qr_private.eligible(who,s.category,s.asset)) order by s.position) as items
    from (
      select u.*,row_number() over(partition by u.session_id order by u.position) as n
      from qr_private.unused u where u.owner_id=who and u.expires_at>at_time
    ) s group by s.session_id
  ) r;

  with daily as (
    select (consumed_at at time zone p_zone)::date as d, count(*) as amount
      from qr_private.publication_history where owner_id=who
        and consumed_at>=((today_local-6)::timestamp at time zone p_zone) group by 1
  )
  select jsonb_agg(jsonb_build_object('date',today_local-i,'count',coalesce(amount,0)) order by i desc)
    into calendar from generate_series(0,6) i left join daily on daily.d=today_local-i;
  select coalesce(jsonb_agg(to_jsonb(r)-'ordinal' order by r.ordinal desc),'[]') into recent
    from (select ordinal,generation_id,background_name,categoria,level,consumed_at,label
      from qr_private.publication_history where owner_id=who order by ordinal desc limit 5) r;
  return jsonb_build_object('now',at_time,'available',available_count,'reserved',reserved_count,
    'today',calendar->6->'count','days',calendar,'sessions',reservations,'recent',recent,
    'next',output->0,'upcoming',case when jsonb_array_length(output)>0 then output-0 else '[]'::jsonb end);
end $$;
revoke all on function public.qr_publication_queue(text,integer,uuid,text,uuid,uuid[],text) from public, anon;
grant execute on function public.qr_publication_queue(text,integer,uuid,text,uuid,uuid[],text) to authenticated;

commit;
