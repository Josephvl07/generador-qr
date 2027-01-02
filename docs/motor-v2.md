# Motor de composición V2 (experimental)

Está en `src/lib/v2` y no lo usa ninguna pantalla de la aplicación. El generador Original
(`src/lib/renderer.ts`) y el Diseñador QR siguen igual. Falta que el propietario apruebe la dirección
visual antes de integrarlo.

## Probarlo

`npm run dev` y abrir `/tests/laboratorio.html`. Vite solo compila `index.html`, así que esa página no
se publica. Permite usar una foto y un QR propios: no salen del navegador.

## Qué causaba los defectos del motor actual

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
5. `verify.ts` lee el resultado con jsQR a 250 y a 200 px, por separado, y comprueba el contenido.

`session.ts` usa la misma función y el mismo lienzo para la vista previa y para el PNG. `recipe.ts`
describe una imagen con un objeto pequeño que permite repetirla igual.

## Medidas

36 fotos, el mismo QR y el mismo lector para los dos motores:

| Nivel | 250 px | 200 px | Los dos |
| --- | --- | --- | --- |
| V1 Medio | 33 | 29 | 29 |
| V1 Agresivo | 34 | 28 | 27 |
| V1 Extreme | 34 | 27 | 27 |
| V2 Al límite, Equilibrado y Seguro | 36 | 36 | 36 |

- De 216 propuestas automáticas con «Al límite», 215 se leen a los dos tamaños y una solo a 250 px.
- Con «Al límite», 34 de 36 se leen a la primera y las otras dos con un retoque mínimo. Aguantan a la vez
  desenfoque, poca luz y ruido 17 de 36; con «Equilibrado», 28. Con la mitad de margen que «Al límite»,
  ninguna.
- Tiempo por imagen con el procesador frenado 4 veces, a 1080 × 1080: V1 Agresivo 0,6 s, V1 Extreme
  0,7 s, V2 Equilibrado 1 s.
- «Al límite» es más débil con ZXing cuando la imagen se ve entre 300 y 500 px de ancho.
- No se ha probado con un iPhone ni un Android reales.

## Para integrarlo

- Añadir la opción junto al Original y compartir la Biblioteca. No hace falta cambiar la versión de IndexedDB.
- Guardar la receta con cada imagen, nunca el texto del QR.
- Las columnas nuevas de la base de datos tienen que existir antes de publicar el cliente.
- No enviar a la cola de publicación imágenes que no se lean a los dos tamaños.

La migración `20270102120000_queue_afterlive.sql` no depende de V2, pero tiene que aplicarse antes de
publicar esta rama: con una sola colección, la cola actual se detiene.
