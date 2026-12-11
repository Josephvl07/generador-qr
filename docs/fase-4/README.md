# Biblioteca privada · fase 4

Capturas de Chrome durante las pruebas locales con cuenta ficticia, fondos sintéticos y un QR de prueba. La app usó el cliente de Supabase con un servidor HTTP local de pruebas. La vista móvil mide 390 × 844 px. El panel nativo de compartir se comprobó con una API simulada.

[Inicio de sesión](01-login.png) · [Generación](02-generacion.png) · [Subida pendiente](03-pendiente.png) · [Tres variantes](04-biblioteca.png) · [Detalle y descarga](05-detalle.png) · [Vista móvil](06-movil.png) · [Confirmación](07-confirmacion.png) · [Después del borrado](08-borrado.png) · [Lote completo](09-lote.png)

## Lote sincronizado

![Una página del lote](09-lote.png)

## Descarga y borrado

La prueba de tres variantes interrumpe el Worker tras guardar el tercer resultado y reabre la aplicación. Comprueba que la descarga tiene el mismo SHA-256 que el PNG local. Después del borrado verifica que quedan dos filas y cuatro objetos, incluidos los dos JPEG de vista previa. Otra prueba deja correr un lote de 20 PNG para comprobar que las subidas comienzan durante la generación.

![Vista móvil de una imagen](06-movil.png)

![Confirmación antes de borrar](07-confirmacion.png)

![Biblioteca después del borrado](08-borrado.png)

## Recuperación tras perder la red

Se interrumpieron tres peticiones consecutivas del mismo PNG. El archivo siguió marcado como pendiente hasta reabrir la app con conexión.

![Subida en pausa](03-pendiente.png)

Para regenerar las capturas, establece `QR_SCREENSHOTS=1` solo durante la ejecución de `npx playwright test tests/cloud.spec.mjs --workers=1`.
