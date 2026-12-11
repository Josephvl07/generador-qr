import { test, expect } from '@playwright/test'

async function enter(page, password = 'solo-local') {
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
}

test('el login es la única entrada y permite revisar la contraseña', async ({ page }) => {
  await page.goto('/#biblioteca')
  await expect(page.getByRole('heading')).toHaveText('Bienvenido')
  await expect(page.getByText('Cerrar sesión')).toHaveCount(0)
  const password = page.getByLabel('Contraseña', { exact: true })
  await expect(password).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Mostrar contraseña' }).click()
  await expect(password).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Ocultar contraseña' }).click()
  await expect(password).toHaveAttribute('type', 'password')
  await enter(page, 'incorrecta')
  await expect(page.getByRole('alert')).toContainText('Correo o contraseña incorrectos')
  await expect(page.getByText('Cerrar sesión')).toHaveCount(0)
})

test('la sesión persiste en el celular hasta cerrarla', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByRole('checkbox')).toBeChecked()
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeInViewport()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390)
  await enter(page)
  await expect(page.getByText('demo@qr.test')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Cerrar sesión')).toBeVisible()
  const second = await context.newPage()
  await second.goto('/')
  await expect(second.getByText('Cerrar sesión')).toBeVisible()
  await second.getByText('Cerrar sesión').click()
  await expect(page.getByRole('heading')).toHaveText('Bienvenido')
  await second.reload()
  await expect(second.getByRole('heading')).toHaveText('Bienvenido')
})

test('sin recordar, el acceso queda en la pestaña actual', async ({ page, context }) => {
  await page.goto('/')
  await page.getByText('Mantener la sesión iniciada').click()
  await enter(page)
  await expect(page.getByText('Cerrar sesión')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Cerrar sesión')).toBeVisible()
  const second = await context.newPage()
  await second.goto('/')
  await expect(second.getByRole('heading')).toHaveText('Bienvenido')
  await expect(second.getByRole('button', { name: 'Iniciar sesión' })).toBeEnabled()
})

test('una sesión sin autorización RLS no muestra contenido privado', async ({ page }) => {
  await page.route('**/rest/v1/qr_owner*', route => route.fulfill({ json: [] }))
  await page.goto('/')
  await enter(page)
  await expect(page.getByRole('alert')).toContainText('Esta cuenta no tiene acceso')
  await expect(page.getByText('Cerrar sesión')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.unroute('**/rest/v1/qr_owner*')
  await enter(page)
  await expect(page.getByText('Cerrar sesión')).toBeVisible()
})

test('un error al verificar permisos mantiene cerrado el acceso', async ({ page }) => {
  await page.route('**/rest/v1/qr_owner*', route => route.fulfill({ status: 403, json: { message: 'denied' } }))
  await page.goto('/')
  await enter(page)
  await expect(page.getByRole('alert')).toContainText('No se pudo verificar el acceso')
  await expect(page.getByText('Cerrar sesión')).toHaveCount(0)
})

test('un fallo temporal oculta el contenido y conserva la sesión al recuperar la conexión', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  await expect(page.getByText('Cerrar sesión')).toBeVisible()
  await page.route('**/rest/v1/qr_owner*', route => route.fulfill({ status: 500, json: { message: 'error' } }))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('No se pudo verificar el acceso')
  await expect(page.getByText('Cerrar sesión')).toHaveCount(0)
  await page.unroute('**/rest/v1/qr_owner*')
  await page.reload()
  await expect(page.getByText('Cerrar sesión')).toBeVisible()
})

for (const type of ['invite', 'recovery']) test(`el enlace ${type} permite definir la contraseña y limpia la URL`, async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async type => {
    const response = await fetch('/auth/v1/token?grant_type=password', {
      method: 'POST', body: JSON.stringify({ email: 'demo@qr.test', password: 'solo-local' }),
    })
    const { access_token, refresh_token } = await response.json()
    location.hash = new URLSearchParams({
      access_token, refresh_token, expires_in: '3600', token_type: 'bearer', type,
    }).toString()
  }, type)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Crea tu contraseña' })).toBeVisible()
  expect(new URL(page.url()).hash).toBe('')
  if (type === 'recovery') {
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Crea tu contraseña' })).toBeVisible()
  }
  await expect(page.getByLabel('Correo electrónico')).toHaveAttribute('readonly')
  await page.getByLabel('Contraseña', { exact: true }).fill('una-frase-de-prueba')
  const update = page.waitForRequest(req => req.method() === 'PUT' && req.url().includes('/auth/v1/user'))
  await page.getByRole('button', { name: 'Guardar contraseña' }).click()
  expect((await update).postDataJSON().password).toBe('una-frase-de-prueba')
  await expect(page.getByRole('link', { name: 'Biblioteca' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Biblioteca' })).toBeVisible()
})

test('la invitación vencida ofrece un nuevo enlace y no envía una contraseña', async ({ page }) => {
  await page.route('**/auth/v1/recover*', route => route.fulfill({ json: {} }))
  await page.goto('/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired')
  await expect(page.getByRole('heading')).toHaveText('Solicita un enlace')
  await expect(page.getByText(/El enlace ya se usó/)).toBeVisible()
  expect(new URL(page.url()).hash).toBe('')
  await expect(page.locator('#password')).toHaveCount(0)
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  const recovery = page.waitForRequest(req => req.url().includes('/auth/v1/recover'))
  await page.getByRole('button', { name: 'Enviar enlace' }).click()
  const request = await recovery
  expect(request.postDataJSON()).toMatchObject({ email: 'demo@qr.test' })
  expect(request.postDataJSON()).not.toHaveProperty('password')
  expect(new URL(request.url()).searchParams.get('redirect_to')).toBe(new URL('/', page.url()).href)
  await expect(page.getByRole('heading')).toHaveText('Revisa tu correo')
  await page.getByText('Volver a iniciar sesión').click()
  await expect(page.getByRole('heading')).toHaveText('Bienvenido')
  await page.getByText('Crear o recuperar contraseña').click()
  await expect(page.getByRole('button', { name: 'Enviar enlace' })).toBeVisible()
})

test('un enlace rechazado no inicia un cambio de contraseña en una sesión anterior', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  await expect(page.getByRole('link', { name: 'Biblioteca' })).toBeVisible()
  await page.goto('/#error=access_denied&error_code=otp_expired')
  await page.reload()
  await expect(page.getByRole('link', { name: 'Biblioteca' })).toBeVisible()
  await expect(page.getByText('Guardar contraseña')).toHaveCount(0)
})

test('el botón queda visible en pantallas pequeñas', async ({ page }) => {
  await page.goto('/')
  for (const [width, height] of [[360, 680], [375, 667], [768, 1024], [1366, 768]]) {
    await page.setViewportSize({ width, height })
    await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width)
  }
})
