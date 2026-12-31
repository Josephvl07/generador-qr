import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { queueDatabase } from './queue-fixture.mjs'

test('Conservar las elegidas, favoritas y estadísticas privadas sin contar dos veces los reintentos',async t=>{
  const owner=randomUUID(), other=randomUUID(), id=randomUUID()
  const {db,login,query}=await queueDatabase(owner,other)
  t.after(()=>db.close())
  const migrate = async file=>db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'))
  await migrate('20261231023429_private_qr_covers.sql')
  await query("insert into public.qr_covers (id,owner_id,state) values ($1,$2,'selected')",[id,owner])
  await migrate('20261231035454_designer_and_favorites.sql')
  const stats = async()=> (await query('select estilo,veces_usado,legibles,vivas,readability from public.qr_styles')).rows
  await login(owner)
  const cover = async()=> (await query('select state,favorite from public.qr_covers')).rows[0]
  assert.deepEqual(await cover(),{state:'selected',favorite:false})
  await query('update public.qr_covers set favorite=true')
  assert.deepEqual(await cover(),{state:'selected',favorite:true})
  await query("update public.qr_covers set state='trash'")
  assert.deepEqual(await cover(),{state:'trash',favorite:false})
  await assert.rejects(query('update public.qr_covers set favorite=true'),{code:'23514'})
  const image=randomUUID()
  const save = (style,id,ok,name)=>query(`insert into public.generations
    (id,background_name,level,scan_ok,low_diversity,storage_path,width,height,seed,
     qr_link,qr_style,qr_colors,qr_readability) values
    ($1,'Prueba','Medio',$2,false,$3,1080,1080,11,$4,$5,$6,$7)
    on conflict(id) do update set qr_style=excluded.qr_style`,[id,ok,owner+'/2026-01/'+name+'.png',
    style?'a'.repeat(64):null,style,style?'{}':null,style?'ok':null])
  await save(null,randomUUID(),true,'original')
  assert.deepEqual(await stats(),[])
  await save('dots',image,true,'primera')
  await save('dots',image,true,'primera')
  await save('dots',randomUUID(),false,'segunda')
  assert.deepEqual(await stats(),[{estilo:'dots',veces_usado:2,legibles:1,vivas:2,readability:'ok'}])
  await query('delete from public.generations where id=$1',[image])
  assert.deepEqual(await stats(),[{estilo:'dots',veces_usado:2,legibles:1,vivas:1,readability:'ok'}])
  await login(other)
  assert.deepEqual(await stats(),[])
  await assert.rejects(query(`insert into public.qr_styles(enlace_asociado,estilo,params_color,veces_usado,
    legibles,vivas,ultima_fecha,readability) values(repeat('a',64),'dots','{}',1,0,1,now(),'ok')`),{code:'42501'})
  await login(null)
  await assert.rejects(stats(),{code:'42501'})
})
