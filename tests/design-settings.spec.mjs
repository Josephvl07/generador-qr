import { test,expect } from '@playwright/test'

test('15 variantes con 3 estilos, prioridades, peso de favoritos y penalización de lectura',async({page})=>{
  await page.goto('/')
  const metrics=await page.evaluate(async()=>{
    const {styleRotation}=await import('/src/lib/style-rotation.ts')
    const run=(size, favorites=[], risk=false, resting=[])=>{
      const entries=['classic','rounded','dots','combo'].map(style=>({style,readability:risk&&style==='dots'?'risky':'ok'}))
      const history=[{estilo:'classic',veces_usado:1,ultima_fecha:'2026-04-02'},
        {estilo:'rounded',veces_usado:1,ultima_fecha:'2026-04-03'},
        {estilo:'dots',veces_usado:1,ultima_fecha:'2026-04-01'}]
      const next=styleRotation(entries,{favorites,excluded:['combo']},history,resting)
      const order=Array.from({length:size},()=>next().style)
      return {first:order[0],totals:entries.map(entry=>order.filter(s=>s===entry.style).length)}
    }
    return {even:run(15),fav:run(20,['rounded']),risk:run(15,[],true),
      rest:run(10,[],false,['rounded']),full:run(15,[],false,['classic','rounded','dots'])}
  })
  expect(metrics.even).toEqual({first:'dots',totals:[5,5,5,0]})
  expect(metrics.fav.totals).toEqual([5,10,5,0])
  expect(metrics.risk.totals).toEqual([6,6,3,0])
  expect(metrics.rest.totals).toEqual([5,0,5,0])
  expect(metrics.full.totals).toEqual([5,5,5,0])
})

test('preferencias, estadísticas por enlace y alternancia sin perder el borrador',async({page})=>{
  const url='https://example.org/galeria'
  await page.route('**/rest/v1/qr_covers*', route=>route.fulfill({json:[]}))
  await page.route('**/functions/v1/qr-covers*',route=>route.fulfill({json:{added:0}}))
  await page.goto('/')
  const id=await page.evaluate(async value=>(await import('/src/lib/designer-store.ts')).linkId(value),url)
  await page.route('**/rest/v1/qr_styles*',route=>route.fulfill({json:[
    {estilo:'dots',veces_usado:7,legibles:7,vivas:4,enlace_asociado:id},
    {estilo:'classic',veces_usado:4,legibles:3,vivas:3,enlace_asociado:id},
  ]}))
  await page.getByLabel('Correo electrónico').fill('demo@qr.test')
  await page.getByLabel('Contraseña',{exact:true}).fill('solo-local')
  await page.getByRole('button',{name:'Iniciar sesión'}).click()
  const visit=name=>page.getByRole('link',{name,exact:true}).click()
  await visit('Ajustes')
  await page.getByLabel('Estilo favorito Combo').click()
  await page.getByRole('checkbox',{name:'Puntos',exact:true}).uncheck()
  await page.reload()
  await expect(page.getByLabel('Estilo favorito Combo')).toHaveAttribute('aria-pressed','true')
  await expect(page.getByRole('checkbox',{name:'Puntos',exact:true})).not.toBeChecked()
  await visit('Generador')
  await visit('Diseñador QR')
  const field=page.getByRole('textbox',{name:'Enlace',exact:true})
  await field.fill(url)
  await page.getByRole('textbox',{name:'Nombre',exact:true}).fill('Mi galería')
  await page.getByRole('button',{name:'Guardar enlace'}).click()
  await page.getByRole('button',{name:'Combo',exact:true}).click()
  await expect(page.getByText('Lectura verificada',{exact:true})).toBeVisible()
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:844})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width)
    if(process.env.QR_PREVIEW) await page.screenshot({path:test.info().outputPath('automatic-design-'+width+'.png'),fullPage:true})
  }
  await visit('Original')
  await expect(page.getByRole('heading',{name:'Genera 20 imágenes con tu QR'})).toBeVisible()
  await visit('Diseñador QR')
  await expect(field).toHaveValue(url)
  await page.getByRole('button',{name:'Portada individual',exact:true}).click()
  await visit('Volver al diseñador')
  await expect(field).toHaveValue(url)
  await visit('Biblioteca')
  await page.getByText('Estadísticas del Diseñador QR').click()
  await expect(page.locator('.design-stats')).toContainText('7 usos · 100 %')
  await expect(page.locator('.design-stats')).toContainText('4 usos · 75 %')
  await expect(page.locator('.design-stats')).toContainText('Mi galería')
  await expect(page.locator('.design-stats')).toContainText('7 imágenes')
})
