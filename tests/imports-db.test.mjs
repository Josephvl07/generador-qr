import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { queueDatabase } from './queue-fixture.mjs'

test('Mis QR protege originales y nombres, y Extreme se guarda sin incluir tandas nuevas en la recuperación',async t=>{
  const owner=randomUUID(), other=randomUUID()
  const {db,login,query}=await queueDatabase(owner,other)
  t.after(()=>db.close())
  await db.exec('alter table storage.buckets add column allowed_mime_types text[]')
  const save = (level)=>query(`insert into public.generations
    (background_name,level,scan_ok,low_diversity,storage_path,width,height,seed)
    values ('Prueba',$1,true,false,$2,1080,1080,12)`,[level,owner+'/2026-01/'+randomUUID()+'.png'])
  await login(owner)
  await save('Agresivo')
  await db.exec('reset role')
  await db.exec(await readFile(new URL('../supabase/migrations/20270102060216_saved_qr_and_extreme.sql',import.meta.url),'utf8'))
  const hash='a'.repeat(64)
  const insert=(id,digest=hash)=>query("insert into public.qr_imports(owner_id,digest,name) values ($1,$2,'Mi QR')",[id,digest])
  const file=(id,path=id+'/'+hash+'.png')=>query("insert into storage.objects(bucket_id,name,owner_id) values ('qr-imports',$1,$2)",[path,id])
  const blocked=p=>assert.rejects(p,{code:'42501'})
  const originals=async()=> (await query("select name from storage.objects where bucket_id='qr-imports'")).rows
  const names=async()=> (await query('select name from public.qr_imports')).rows
  assert.deepEqual((await query("select public,allowed_mime_types from storage.buckets where id='qr-imports'")).rows,
    [{public:false,allowed_mime_types:['image/png']}])
  await login(owner)
  await save('Extreme')
  assert.deepEqual((await query('select level,qr_legacy from generations order by level')).rows,
    [{level:'Agresivo',qr_legacy:true},{level:'Extreme',qr_legacy:false}])
  await insert(owner)
  await file(owner)
  assert.equal((await originals()).length,1)
  await assert.rejects(insert(owner),{code:'23505'})
  await blocked(insert(other))
  await blocked(file(owner,other+'/'+hash+'.png'))
  await blocked(file(owner,owner+'/prueba.png'))
  await query("update public.qr_imports set name='Renombrado'")
  assert.deepEqual(await names(),[{name:'Renombrado'}])
  await blocked(query("update public.qr_imports set digest=repeat('b',64)"))
  await login(other)
  assert.deepEqual(await names(),[])
  assert.deepEqual(await originals(),[])
  await blocked(insert(other))
  await blocked(file(other))
  await login(null)
  await blocked(names())
  await blocked(insert(other))
  assert.deepEqual(await originals(),[])
  await blocked(file(other))
})
