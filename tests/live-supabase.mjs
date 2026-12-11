// Prueba optativa contra el proyecto real. Ejecutar solo con:
// node --env-file=.env.local tests/live-supabase.mjs
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'

const url = process.env.VITE_SUPABASE_URL?.trim()
const key = process.env.VITE_SUPABASE_ANON_KEY?.trim()
const email = process.env.QR_TEST_EMAIL
const password = process.env.QR_TEST_PASSWORD
let stage = 'configuración local y clave pública'

function check(ok) {
  if (!ok) throw new Error('Comprobación fallida')
}

function publicKey(value) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return true
  const parts = value.split('.')
  return parts.length === 3 && JSON.parse(Buffer.from(parts[1], 'base64url')).role === 'anon'
}

async function data(request) {
  const result = await request
  check(!result.error)
  return result.data
}

async function run() {
  check(url && key && email && password && publicKey(key))
  const endpoint = new URL(url)
  check(endpoint.origin === url.replace(/\/$/, '') && endpoint.protocol === 'https:')
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  const owner = createClient(url, key, options)
  const guest = createClient(url, key, options)
  const bucket = owner.storage.from('images')
  const anonymous = guest.storage.from('images')
  const png = await readFile(new URL('../muestras/prueba-1080.png', import.meta.url))
  stage = 'inicio de sesión'
  const { user } = await data(owner.auth.signInWithPassword({ email, password }))
  const id = randomUUID()
  const probe = randomUUID()
  const folder = user.id + '/' + new Date().toISOString().slice(0, 7)
  const path = folder + '/' + id + '.png'
  const row = {
    id, owner_id: user.id, background_name: 'Prueba temporal', storage_path: path,
    width: 1080, height: 1080, seed: 1, level: 'Medio', scan_ok: true,
    low_diversity: false, min_hamming_distance: null,
  }
  const rows = () => owner.from('generations').select('id,storage_path')
    .eq('owner_id', user.id).in('id', [id, probe])
  const objects = () => bucket.list(folder, { search: id })
  let started = false
  try {
    stage = 'autorización del propietario'
    const entry = await data(owner.from('qr_owner').select('user_id').single())
    check(entry.user_id === user.id)
    check(!(await data(rows())).length && !(await data(objects())).length)

    stage = 'subida privada e inserción'
    started = true
    await data(bucket.upload(path, png, { contentType: 'image/png', upsert: false }))
    await data(owner.from('generations').insert(row))
    stage = 'listado y descarga del propietario'
    const saved = await data(rows())
    check(saved.length === 1 && saved[0].storage_path === path)
    check((await data(objects())).some(file => file.name === id + '.png'))
    const downloaded = await data(bucket.download(path))
    check(png.equals(Buffer.from(await downloaded.arrayBuffer())))

    stage = 'bloqueo de lectura anónima en generations'
    const read = await guest.from('generations').select('id').eq('id', id)
    check(read.error?.code === '42501' || (!read.error && read.data.length === 0))
    stage = 'bloqueo de escritura anónima en generations'
    const write = await guest.from('generations').insert({
      ...row, id: probe, storage_path: folder + '/' + probe + '.png',
    })
    check(write.error?.code === '42501')

    stage = 'bloqueo de lectura anónima del PNG existente'
    const denied = ({ error }) => error && (
      [error.status, error.statusCode].some(code => [401, 403, 404].includes(Number(code))) ||
      ['AccessDenied', 'NoSuchKey', 'Unauthorized'].includes(error.code)
    )
    check(denied(await anonymous.download(path)))
    // La ruta pública es distinta de la API de descarga autenticada.
    const publicRead = await fetch(anonymous.getPublicUrl(path).data.publicUrl, { redirect: 'error' })
    check([400, 401, 403, 404].includes(publicRead.status))
    stage = 'bloqueo de escritura anónima sobre el PNG existente'
    check(denied(await anonymous.update(path, png, { contentType: 'image/png' })))
  } finally {
    const originalStage = stage
    try {
      if (started) {
        stage = 'limpieza de los datos temporales'
        const deleted = await Promise.allSettled([
          data(bucket.remove([path])),
          data(owner.from('generations').delete().eq('owner_id', user.id).in('id', [id, probe])),
        ])
        check(deleted.every(result => result.status === 'fulfilled'))
        check(!(await data(rows())).length && !(await data(objects())).length)
      }
      stage = originalStage
    } finally {
      await owner.auth.signOut({ scope: 'local' })
    }
  }
}

try {
  await run()
  console.log('Supabase real verificado. Acceso privado, bloqueo anónimo y limpieza correctos.')
} catch {
  // No volcar mensajes del SDK, cabeceras, credenciales ni rutas personales.
  console.error('La prueba de Supabase falló durante la etapa de ' + stage + '.')
  process.exitCode = 1
}
