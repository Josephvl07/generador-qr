# Motor de composición V2

Está en `src/lib/v2` y lo usa la pestaña **V2** (`src/pages/V2.tsx`). El generador Original
(`src/lib/renderer.ts`) y el Diseñador QR siguen igual.

## Qué causaba los defectos del motor Original

- **Niebla.** Cuando un QR no se lee, cada reintento sustituye la luz de alrededor por un valor casi
  constante. Al tercero cambia más de la mitad de la foto, hasta unos 268 px del código. Lo provoca la
  textura fina bajo los módulos; por eso importa dónde se coloca.
- **Franja.** Un degradado recto en el borde, en el 70 % de las semillas. No ayuda a leer.
- **Color.** El matiz gira siempre entre 14,4 y 28,8 grados.
- **Módulos rojos.** El modo «overlay» con tinta oscura apaga el verde y el azul sobre tonos cálidos.
- **Aspecto de pegatina.** Una sola tinta y una sola opacidad para todo el código, colocado sin mirar la foto.

## Cómo funciona

1. `placement.ts` encuadra alrededor del motivo y busca zonas donde haya que cambiar poco.
2. `qr-code.ts` y `adapt.ts` eligen los bits de relleno para que los módulos coincidan con la foto. El
   contenido es el mismo, byte a byte.
3. `light.ts` da a cada módulo una curva de tono y repite con `reader.ts`, un lector simulado, hasta que
   todos quedan del lado correcto con el menor cambio.
4. `paint.ts` aplica esas curvas a los píxeles de la foto. No hay capas, tinta ni desenfoques.
5. `verify.ts` lee el resultado con jsQR a 250 y a 200 px, por separado, y comprueba el contenido. Si
   alguna lectura no es firme, `engine.ts` mueve el código tres píxeles o añade algo de contraste.

`session.ts` usa la misma función y el mismo lienzo para la vista previa y para el PNG. `batch.ts` hace
las tandas de 20 y pide, además, que la imagen la lea un verificador ajeno al motor.

## Qué se guarda

No hay columnas nuevas ni cambia la versión de IndexedDB.

- `recipe.ts` describe una imagen con un objeto pequeño que permite repetirla igual. `key.ts` lo escribe
  en `params_key`, el campo que ya evitaba las repeticiones, con el prefijo `v2.`. De ahí salen el nombre
  del camuflaje, el filtro de la Biblioteca y **Ajustar en V2**.
- Nunca se guarda el texto del QR: solo seis cifras de su huella SHA-256, para distinguir dos códigos
  puestos en el mismo sitio. Al ajustar una imagen, el contenido se lee de su propio PNG.
- `level` admite solo los niveles del Original. «Al límite» se guarda como Extreme, «Equilibrado» como
  Medio y «Seguro» como Conservador. Los últimos consumos de la cola muestran ese nombre.

Cambiar el motor cambia el resultado de las recetas guardadas. Los PNG de la Biblioteca no se alteran,
pero **Ajustar en V2** dejaría de abrir una imagen idéntica: conviene subir el número de `engine`.

## Medidas

36 fotos, el mismo QR y el mismo lector para los dos motores:

| Nivel | 250 px | 200 px | Los dos |
| --- | --- | --- | --- |
| Medio | 33 | 29 | 29 |
| Agresivo | 34 | 28 | 27 |
| Extreme | 34 | 27 | 27 |
| V2 Al límite, Equilibrado y Seguro | 36 | 36 | 36 |

Resistencia de 60 propuestas automáticas en diez fotos. Cuenta solo si se lee a los dos tamaños:

| V2 | Tal cual | Algo movida | Con poca luz | Con ruido |
| --- | --- | --- | --- | --- |
| Al límite | 60 | 54 | 46 | 31 |
| Equilibrado | 60 | 58 | 58 | 50 |
| Seguro | 60 | 60 | 60 | 57 |

- En ocho tandas de 30 imágenes, siete «Al límite» y una «Equilibrado», con una o con diez portadas, las
  240 se leen con el motor, con el verificador del Original y con jsQR sobre la reducción del navegador.
- Tiempo por imagen con el procesador frenado 4 veces, a 1080 × 1080: V1 Agresivo 0,6 s, V1 Extreme
  0,7 s, V2 Equilibrado alrededor de 1 s. «Al límite» tarda más cuando tiene que buscar una lectura firme.
- «Al límite» es más débil con ZXing cuando la imagen se ve entre 300 y 500 px de ancho.
- No se ha probado con un iPhone ni un Android reales.
