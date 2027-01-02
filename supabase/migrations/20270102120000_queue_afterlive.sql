-- PENDIENTE DE APROBACIÓN. No ejecutar en producción sin el visto bueno del titular.
-- Una vez aprobada, aplicar después de 20261230155952_publication_queue.sql y antes de
-- publicar la web que genera solo con portadas de afterlive.
--
-- Todas las portadas comparten la categoría «afterlive». Con la regla de las tres últimas
-- categorías, la cola se quedaba sin siguiente tras consumir una sola, y una sesión exigía
-- cuatro categorías. Estas imágenes pasan a alternarse por portada, con la regla que ya
-- existía para los cinco últimos fondos. Las demás categorías conservan la suya.
--
-- Solo redefine dos funciones internas. No cambia tablas, datos, firmas ni permisos.
-- Para deshacerla basta con volver a definirlas con el cuerpo de la migración original.
begin;

-- El ensayo de una sesión incluye cada elección en las dos ventanas móviles.
-- Los niveles todavía sin usar empatan entre sí. La fecha y el UUID resuelven empates FIFO.
create or replace function qr_private.plan(p_owner uuid, p_size integer, p_at timestamptz, p_complete boolean default false)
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
        and u.id <> all(ids) and (u.category='afterlive' or u.category <> all(cats[1:3])) and u.asset <> all(photos[1:5])
        and not (coalesce(skipped->(depth::text),'{}') ? (u.category||'/'||u.asset))
      order by coalesce(array_position(levels,u.level),100) desc,u.created_at,u.id limit 1;
    if not found then
      exit when not p_complete or depth=1;
      -- Cada portada de afterlive cuenta como una categoría propia.
      if skipped='{}' and not (
        select count(*)>=p_size
          and count(distinct case when u.category='afterlive' then u.asset else u.category end)>=least(4,p_size)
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
create or replace function qr_private.eligible(p_owner uuid, p_category text, p_asset text)
returns boolean language sql stable security invoker set search_path='' as $$
  select not exists (
    select from (
      select categoria,asset_id,row_number() over(order by ordinal desc) as n
      from qr_private.publication_history where owner_id=p_owner order by ordinal desc limit 5
    ) r where (p_category<>'afterlive' and r.n<=3 and r.categoria=p_category) or r.asset_id=p_asset
  )
$$;
revoke all on function qr_private.plan(uuid,integer,timestamptz,boolean), qr_private.eligible(uuid,text,text) from public, anon;
grant execute on function qr_private.plan(uuid,integer,timestamptz,boolean), qr_private.eligible(uuid,text,text) to authenticated;

commit;
