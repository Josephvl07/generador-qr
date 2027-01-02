import { test, expect } from '@playwright/test'

const ready = page => expect(page.locator('.lab-sample').first()).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 })
const frame = page => page.locator('.lab-frame').boundingBox()

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/laboratorio.html')
  await ready(page)
})

test('Laboratorio · arrastra, cambia el tamaño y guarda lo mismo que enseña', async ({ page }) => {
  test.setTimeout(90_000)
  const samples = page.locator('.lab-sample')
  await expect(samples).toHaveCount(2)
  await expect(samples.nth(0)).toContainText('A 250 píxeles')
  await expect(samples.nth(1)).toContainText('A 200 píxeles')
  await expect(samples.nth(0).getByText('Se lee', { exact: true })).toBeVisible()
  await expect(samples.nth(1).getByText('Se lee', { exact: true })).toBeVisible()

  const before = await frame(page)
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  await page.mouse.move(before.x + before.width / 2 - 50, before.y + before.height / 2 + 35, { steps: 5 })
  await page.mouse.up()
  await ready(page)
  const moved = await frame(page)
  expect(moved.x - before.x).toBeCloseTo(-50, 0)
  expect(moved.y - before.y).toBeCloseTo(35, 0)

  // La esquina cambia el tamaño sin mover el centro.
  await page.mouse.move(moved.x + moved.width, moved.y + moved.height)
  await page.mouse.down()
  await page.mouse.move(moved.x + moved.width + 20, moved.y + moved.height + 20, { steps: 4 })
  await page.mouse.up()
  await ready(page)
  const larger = await frame(page)
  expect(larger.width).toBeGreaterThan(moved.width + 30)
  expect(larger.x + larger.width / 2).toBeCloseTo(moved.x + moved.width / 2, 0)

  // «Ver sin QR» enseña la misma foto con el mismo encuadre.
  await page.getByRole('button', { name: 'Ver sin QR' }).click()
  await expect.poll(() => page.evaluate(() => {
    const [made, clean] = [...document.querySelectorAll('.lab-photo > canvas')].map(canvas => canvas.getContext('2d').getImageData(0, 0, 1080, 1080).data)
    let changed = 0
    for (let i = 0; i < made.length; i += 4) changed += +(made[i] !== clean[i])
    return changed / (made.length / 4)
  })).toBeLessThan(.6)
  await page.getByRole('button', { name: 'Ver con QR' }).click()

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Guardar PNG' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.png$/)
  await expect(page.locator('.lab-settings [role=status]')).toContainText('idéntica, píxel a píxel')
})

test('Laboratorio · teclado, niveles, estilos y formato vertical', async ({ page }) => {
  test.setTimeout(90_000)
  const before = await frame(page)
  await page.locator('.lab-frame').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+ArrowDown')
  await ready(page)
  const moved = await frame(page), width = (await page.locator('.lab-photo').boundingBox()).width
  expect((moved.x - before.x) / width).toBeCloseTo(.01, 2)
  expect((moved.y - before.y) / width).toBeCloseTo(.05, 2)

  const changes = []
  for (const name of ['Al límite', 'Seguro']) {
    await page.getByRole('button', { name, exact: true }).click()
    await ready(page)
    changes.push(Number((await page.getByText('La foto cambia de media').innerText()).match(/media ([\d,]+)/)[1].replace(',', '.')))
  }
  expect(changes[0]).toBeLessThan(changes[1])
  for (const name of ['Relieve', 'Puntos', 'Vertical']) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await ready(page)
  }
  // Mover la foto cambia lo que se ve, no dónde está el código.
  const spot = await frame(page), look = () => page.locator('.lab-photo > canvas').first().evaluate(canvas => canvas.toDataURL('image/jpeg', .5)), photo = await look()
  const slider = page.getByLabel('Mover la foto a los lados')
  await slider.fill(Number(await slider.inputValue()) > 0 ? '-1' : '1')
  await ready(page)
  const other = await frame(page)
  expect([other.x, other.y]).toEqual([spot.x, spot.y])
  expect(await look()).not.toBe(photo)
  const tall = await page.locator('.lab-photo').boundingBox()
  expect(tall.height / tall.width).toBeCloseTo(1920 / 1080, 1)
  expect(await page.locator('.lab-photo > canvas').first().evaluate(canvas => [canvas.width, canvas.height])).toEqual([1080, 1920])
})

test('Laboratorio · explica qué hacer si el archivo no contiene un QR', async ({ page }) => {
  await page.getByLabel('Usar mi QR').setInputFiles('tests/fixtures/fotos/nubes-de-coral.webp')
  await expect(page.getByRole('alert')).toContainText('No se encontró un QR')
  await page.getByLabel('Usar mi QR').setInputFiles('tests/fixtures/qr.png')
  await expect(page.getByRole('alert')).toBeHidden({ timeout: 30_000 })
})

for (const theme of ['light', 'dark']) test(`Laboratorio · cabe en un móvil, tema ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
  const small = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    heights: [...document.querySelectorAll('.lab button, .lab-files label')].filter(element => !element.closest('.lab-photos')).map(element => element.getBoundingClientRect().height),
  }))
  expect(small.overflow).toBeLessThanOrEqual(0)
  for (const height of small.heights) expect(height).toBeGreaterThanOrEqual(44)
})
