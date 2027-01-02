import { test, expect } from '@playwright/test'

const button = (page, name) => page.getByRole('button', { name, exact:true })
const click = (page,name)=>button(page,name).click()
const upload = page=>page.getByLabel('Archivo QR',{ exact:true }).setInputFiles('tests/fixtures/qr.png')
const amount = page=>page.getByLabel('Cuántas portadas usar')
const dialog = page=>page.getByRole('dialog',{name:'Agregar portada'})
const mark = (page,n)=>click(dialog(page),'Marcar portada #'+n)
const id = n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0')

async function setup(page) {
  test.setTimeout(110_000)
  await page.context().route(url => /^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1', route=>route.abort())
  await page.goto('/')
  const rows = Array.from({length:30},(_,i)=>({
    id:id(i+1), position:i+1, favorite:i===0, state:i<3?'selected':i===3?'trash':i===4?'removed':'available',
  }))
  const images = await page.evaluate(() => {
    const canvas=document.createElement('canvas')
    canvas.width=480
    canvas.height=640
    const ctx=canvas.getContext('2d')
    return Array.from({length:30},(_,i)=>{
      const fill=ctx.createLinearGradient(0,0,480,640)
      fill.addColorStop(0,'hsl('+i*117+',62%,75%)')
      fill.addColorStop(1,'hsl('+(i*117+74)+',60%,56%)')
      ctx.fillStyle=fill
      ctx.fillRect(0,0,480,640)
      ctx.fillStyle='#ffffff60'
      ctx.beginPath()
      ctx.arc(i*57%480,i*77%640,140,0,Math.PI*2)
      ctx.fill()
      return canvas.toDataURL('image/jpeg').split(',')[1]
    })
  })
  await page.route('**/rest/v1/qr_covers*',route=>{
    expect(route.request().method()).toBe('GET')
    return route.fulfill({json:rows})
  })
  await page.route('**/rest/v1/qr_styles*',route=>route.fulfill({json:[]}))
  await page.route('**/functions/v1/qr-covers*',route=>{
    const {sync,ids} = route.request().postDataJSON()
    if (sync) return route.fulfill({json:{added:0}})
    expect(ids.length).toBeLessThanOrEqual(4)
    const files = rows.filter(row=>ids.includes(row.id))
    expect(files.some(row=>['trash','removed'].includes(row.state))).toBe(false)
    return route.fulfill({json:{covers:files.map(row=>({id:row.id,jpeg_base64:images[row.position-1]}))}})
  })
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña',{exact:true}).fill('solo-local')
  await click(page,'Iniciar sesión')
  await expect(page.getByText('3 portadas elegidas',{exact:true})).toBeVisible()
  return rows
}

async function results(page) {
  await expect(page.locator('.variant-tile')).toHaveCount(20,{timeout:85_000})
  return page.evaluate(async ()=>{
    const {getSession} = await import('/src/lib/auth.ts')
    const {localVariants} = await import('/src/lib/batch-store.ts')
    const rows=await localVariants((await getSession()).user.id)
    return rows.map(row=>row.asset_id)
  })
}

test('elige una mezcla de favoritas, elegidas y biblioteca sin alterar el catálogo y reparte las 20 imágenes',async ({page})=>{
  await setup(page)
  await click(page,'Agregar portada')
  const modal = dialog(page)
  await expect(modal).toBeVisible()
  const qty=amount(page)
  await qty.fill('0')
  await expect(button(modal,'Marcar portada #1')).toBeDisabled()
  await qty.fill('21')
  await expect(button(modal,'Marcar portada #1')).toBeDisabled()
  await qty.fill('3')
  await click(modal,'Favoritas')
  await mark(page,1)
  await click(modal,'Elegidas')
  await mark(page,3)
  await expect(button(modal,'Usar 3 portadas')).toBeDisabled()
  await click(modal,'Biblioteca')
  await expect(button(modal,'Marcar portada #4')).toHaveCount(0)
  await expect(button(modal,'Marcar portada #5')).toHaveCount(0)
  await expect(modal.locator('.cover-card img')).toHaveCount(24)
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:820})
    expect(await modal.evaluate(element=>element.scrollWidth-element.clientWidth)).toBe(0)
    if (process.env.QR_PREVIEW) await page.screenshot({path:test.info().outputPath('manual-covers-'+width+'.png')})
  }
  await click(modal,'Página siguiente')
  await mark(page,29)
  await expect(button(modal,'Marcar portada #30')).toBeDisabled()
  await click(modal,'Lote')
  await expect(modal.locator('.cover-card')).toHaveCount(3)
  await click(modal,'Usar 3 portadas')
  await expect(page.getByText('20 imágenes con #1, #3, #29')).toBeVisible()
  await click(page,'Agregar portada')
  await mark(page,3)
  await click(modal,'Cancelar')
  await expect(page.getByText('20 imágenes con #1, #3, #29')).toBeVisible()
  await upload(page)
  const assets=await results(page)
  const counts=[1,3,29].map(n=>assets.filter(asset=>asset==='afterlive-'+id(n)).length)
  expect(counts.sort()).toEqual([6,7,7])
  await expect(button(page,'Elegidas')).toBeEnabled()
  await click(page,'Elegidas')
  await expect(button(page,'Agregar portada')).toHaveAttribute('aria-pressed','false')
})

test('comparte la selección con el Diseñador y usa las 20 portadas una vez cada una',async ({page})=>{
  await setup(page)
  await click(page,'Agregar portada')
  await mark(page,2)
  await click(dialog(page),'Usar 1 portada')
  await page.getByRole('link',{name:'Diseñador QR',exact:true}).first().click()
  await expect(page.getByRole('heading',{name:'Diseñador QR',exact:true})).toBeVisible()
  await expect(page.getByRole('group',{name:'Portadas para el lote'})).toContainText('20 imágenes con #2')
  await click(page,'Agregar portada')
  await amount(page).fill('20')
  await click(dialog(page),'Biblioteca')
  const chosen=[2,...Array.from({length:19},(_,i)=>i+6)]
  for(const n of chosen.slice(1)) await mark(page,n)
  await click(dialog(page),'Usar 20 portadas')
  await page.getByRole('textbox',{name:'Enlace',exact:true}).fill('https://ejemplo.test/galeria')
  await click(page,'Generar 20 imágenes')
  const ids=await results(page)
  expect(new Set(ids)).toEqual(new Set(chosen.map(n=>'afterlive-'+id(n))))
})

test('si una portada desaparece, bloquea el lote y permite sustituirla antes de generar',async ({page})=>{
  const rows=await setup(page)
  await click(page,'Agregar portada')
  await amount(page).fill('2')
  await mark(page,1)
  await mark(page,2)
  await click(dialog(page),'Usar 2 portadas')
  rows[1].state='trash'
  await upload(page)
  await expect(page.getByRole('alert')).toContainText('Una portada ya no está disponible')
  await expect(page.locator('.variant-tile')).toHaveCount(0)
  await click(page,'Agregar portada')
  await click(dialog(page),'Elegidas')
  await mark(page,3)
  await click(dialog(page),'Usar 2 portadas')
  await expect(page.getByText('20 imágenes con #1, #3',{exact:true})).toBeVisible()
})
