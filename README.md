# Generador QR

Aplicación privada para componer PNG en el navegador. Supabase guarda los QR importados, los resultados de los lotes, sus miniaturas, el historial de uso y los fondos personales que elijas guardar. La referencia y los resultados de la prueba individual se quedan en el dispositivo.

[Ejecutar en local](#ejecutar-en-local) · [Configurar Supabase](#conectar-una-cuenta-real) · [Publicar en GitHub Pages](#publicar-en-github-pages) · [Capturas del flujo](docs/fase-4/README.md)

## Ejecutar en local

Usa Node.js 24. Ejecuta `npm ci`, [configura Supabase](#conectar-una-cuenta-real) y arranca el proyecto con `npm run dev`. Abre la dirección que indique Vite. Sin configuración de Supabase solo se muestra el acceso bloqueado. El servidor simulado de Playwright se limita a las pruebas.

La interfaz sigue el tema del sistema hasta que elijas **Modo oscuro** o **Modo claro**. El navegador recuerda tu elección y los PNG conservan sus colores.

## Generación automática de 20 imágenes

Si Chrome muestra la pantalla antigua de 15 PNG, abre [el generador actualizado](https://qr.pecesito67.com/generador/) con conexión. Esta ruta evita la copia antigua de la página principal. También puedes pulsar **Ctrl + Mayús + R** en escritorio cuando no haya un lote en curso. Se conservan la sesión, las preferencias y los archivos locales.

**Generador → Original** abre en automático. Basta con el QR original en PNG de al menos 300 × 300 px. La pestaña **V2** camufla el código con la luz y los colores de la portada, y **Diseñador QR** es independiente. Las tres usan la misma Biblioteca privada.

1. Elige el camuflaje. **Conservador** prioriza la visibilidad, **Medio** equilibra visibilidad y mezcla con el fondo, **Agresivo** integra la tinta en la foto y **Extreme** aumenta la transparencia. El nivel inicial es Medio y el navegador recuerda el último elegido para esa cuenta.
2. Pulsa **Subir QR y generar 20** o arrastra el PNG para generar en cuanto se valide. Con **Mis QR → Usar QR** puedes seleccionar un archivo guardado, revisar las portadas y pulsar **Generar 20 imágenes**.
3. En **Ver imágenes**, toca la que quieras y pulsa **Descargar PNG**. Comprueba en especial los QR marcados para revisión.
4. Pulsa **Generar otras 20** para repetir con el mismo QR. Puedes cambiar el camuflaje entre tandas. Volver a la pantalla o recargarla por sí solo no inicia una tanda.

En **Más opciones** puedes elegir el formato vertical o añadir una referencia visual antes de importar el QR. El formato inicial es cuadrado. La aplicación no impone una cuota acumulada de tandas. El espacio disponible en el dispositivo y en Supabase condiciona cuántas imágenes puedes conservar. Las subidas pendientes no impiden iniciar otra tanda.

### Mis QR

Al importar un PNG en Original, V2, Prueba individual, Usar mis fotos o Diseñador QR → Desde imagen, se conserva una copia exacta del archivo con su nombre. Incluye los metadatos originales si los había. La limpieza de metadatos sigue aplicándose a las exportaciones. Los archivos idénticos se guardan una sola vez. Pulsa el lápiz para cambiar el nombre. **Quitar QR** despeja el generador y conserva la copia privada.

Sin conexión, los originales quedan en IndexedDB para sincronizarse cuando regrese la red. En un segundo dispositivo abre **Mis QR** con conexión para descargar los archivos que quieras reutilizar. Si dos archivos tienen el mismo nombre, la miniatura y el identificador corto permiten distinguirlos.

Al entrar en tu cuenta con conexión, el navegador intenta recuperar los códigos anteriores a la migración. Prueba primero las miniaturas y después los PNG privados, agrupados por lote. Reconstruye un QR clásico de nivel H y comprueba sus bytes sin abrir el enlace. Estos archivos llevan el nombre **Recuperado**. Si no queda una composición legible, si los datos no caben con nivel H o si quieres el aspecto original, vuelve a importar el PNG. La recuperación puede continuar con el diálogo cerrado y se reanuda al volver a abrirlo.

### V2

Abre [V2](https://qr.pecesito67.com/v2/), sube tu QR y recorre las portadas con las flechas. No se pone ninguna capa encima de la foto: cada módulo la aclara o la oscurece, así que conserva sus colores y su textura. La vista previa es la imagen final, píxel a píxel.

- **Mover el código.** Arrástralo o tira de su esquina para cambiar el tamaño. En un móvil, tócalo antes. **Otra propuesta** cambia el encuadre y **Cambiar de sitio** busca otra zona de la misma foto. En **Ajustes finos** están el giro, las esquinas y el encuadre de la portada.
- **Camuflaje.** **Al límite** usa el contraste justo para que se lea. **Equilibrado** resiste mejor la poca luz y el movimiento. **Seguro** se nota más y sirve para imprimir o ver de lejos.
- **Lectura.** Cada imagen se lee a 250 y a 200 px de ancho, por separado, y se comprueba que el contenido sea el mismo. **Ver cómo se lee en pequeño** enseña las dos pruebas.
- **Generar 20 imágenes** aplica ese aspecto a las portadas elegidas y busca el mejor sitio en cada una. **Guardar solo esta imagen** guarda la de la vista previa.
- En la Biblioteca, estas imágenes llevan el nombre de su camuflaje, por ejemplo **V2 · Al límite**, y se pueden filtrar por él. Al abrir una, **Ajustar en V2** recupera su portada, su QR y sus ajustes para retocarla. La original se conserva.

V2 vuelve a dibujar el QR: lleva el mismo contenido que el PNG importado, pero no su dibujo ni su logo. El motor y sus medidas se explican en [docs/motor-v2.md](docs/motor-v2.md).

### Diseñador QR

Abre el [Diseñador QR](https://qr.pecesito67.com/disenador/) y pega un enlace HTTP o HTTPS o importa el PNG de un QR. La lectura ocurre en el navegador sin visitar el enlace. Con **Desde imagen** y **Rotar estilos** desactivado se usa el archivo original, incluso si contiene texto en lugar de una URL.

Elige Clásico, Redondeado, Puntos, Diamante, Gradiente o Combo. **Colores, esquinas y centro** permite cambiar la paleta y los ojos del QR y añadir un emoji o un logo. **Descargar QR** exporta el estilo de la vista previa como PNG independiente. Para el lote, revisa las portadas y pulsa **Generar 20 imágenes**.

- Los QR redibujados se codifican con nivel H y contraste mínimo de 4,5 a 1. Se comprueba que la URL coincida a 512, 250 y 200 px. El emblema ocupa como máximo el 18 % del lado del código. Una lectura en pantalla puede variar según el teléfono.
- **Rotar estilos** empieza activado. Los estilos de igual peso se reparten por turnos, priorizando los menos recientes por enlace. Un diseño que falla a 250 o 200 px recibe la mitad de peso. Los que fallan a 512 px se apartan del lote. En **Ajustes → Estilos favoritos** una estrella duplica el peso y la casilla permite excluir un estilo. Con **Desde enlace**, desactiva la rotación para fijar el estilo de la vista previa.
- Los enlaces guardados, nombres y estilos utilizados quedan en el almacenamiento local de esa cuenta y dispositivo. **Biblioteca → Estadísticas del Diseñador QR** muestra lecturas y usos acumulados, y las imágenes aún guardadas por enlace. Supabase agrupa los estilos por un identificador SHA-256 de la URL. En otro dispositivo verás un identificador corto hasta que guardes allí ese mismo enlace. El QR de cada imagen sigue conteniendo el destino y puede leerse al compartirla.

### Selección de fondos

Las tandas automáticas de Original, V2 y Diseñador usan solo las portadas de afterlive. Abre **afterlive** desde el menú principal o entra directamente en [la galería privada](https://qr.pecesito67.com/portadas/). También puedes pulsar **Elegir portadas** en el generador. Recorre las fotos de 24 en 24 o ve directamente al número de una portada.

- Para elegir solo las portadas de una tanda, pulsa **Agregar portada**, escribe una cantidad de 1 a 20 y combina **Favoritas**, **Elegidas** y **Biblioteca**. Revisa **Lote** y confirma con **Usar portadas**. Las 20 imágenes se reparten entre las elegidas, con una diferencia máxima de una imagen. Esta selección es temporal y compartida por las tres pestañas.
- Marca portadas, incluso en páginas distintas, y pulsa **Añadir a mi selección**. Mientras haya elegidas solo se usarán esas. Cuando quites la última de la selección se volverán a usar todas las disponibles.
- En **Elegidas**, marca una o más fotos y pulsa **Añadir a favoritas**. Puedes consultar la pestaña **Favoritas** y generar con **Solo favoritas**. Quitar la estrella conserva la elección. Sacar la foto de Elegidas o enviarla a la papelera quita la estrella.
- **Portada individual** abre la galería. **Usar portada** fija esa foto para las 20 composiciones sin modificar tus listas. Para volver a rotar las fotos, pulsa **Elegidas** o **Todas** en el generador.
- **Enviar a papelera** las aparta del generador. Desde **Papelera** puedes restaurarlas o confirmar **Eliminar definitivamente**. Se conserva el identificador de baja para impedir que se reincorporen. Tus PNG ya generados y los originales de AfterliveHub se conservan.
- La lista se guarda por cuenta. El generador da prioridad a las portadas menos usadas. Con menos de 20 disponibles crea varias composiciones de cada una hasta completar la tanda. Para conservar más del encuadre de las portadas altas, prueba **Más opciones → Vertical**.
- Las fotos se descargan a petición y se guardan en el navegador para reutilizarlas. La sincronización consulta las novedades del catálogo público al abrir el generador o la galería cuando han pasado seis horas, al recuperar conexión o al pulsar **Actualizar**. Se limita a seis páginas por recorrido y recuerda dónde continuar. Solo usa lecturas públicas del catálogo y de portadas.

Entre las portadas menos usadas, el motor evalúa la luz en el área del QR, la proporción de superficie lisa y el detalle fino, incluido el margen. Favorece luminancias de 120 a 200 y reduce la prioridad de las portadas usadas recientemente. Una portada oscura también llega a su turno: si ninguna ofrece una zona adecuada, decide el uso reciente y el motor adapta el contraste al componer.

- En **Ajustes**, **Tandas consecutivas** indica cuántos lotes seguidos pueden usar una foto antes de que descanse un lote. Por defecto es 1. **Fondos candidatos** indica entre cuántos de los mejor puntuados se realiza el sorteo ponderado. Por defecto son 5. Las preferencias se guardan por cuenta en este navegador.
- Para incorporar una foto, abre **Usar mis fotos**, selecciona el fondo importado, elige una categoría y pulsa **Añadir a biblioteca**. Se guarda una copia JPEG de hasta 1920 px de lado largo en el bucket privado `backgrounds`. Con **Mis fondos → Usar fondo** podrás recuperarla en otro dispositivo. Tus fotos se usan en los lotes manuales y en la prueba individual, no en las tandas automáticas.
- En **Biblioteca → Estadísticas de fondos** se muestran los tres fondos y las tres categorías con más usos confirmados. Cada PNG suma un uso. Borrar el PNG conserva la estadística y su reserva para evitar repeticiones. Las imágenes hechas con los fondos que antes traía la aplicación siguen en la Biblioteca con su categoría, sus estadísticas y su sitio en la cola.

### Cómo se evitan las repeticiones

Cada lote tiene un identificador. Cada variante registra el fondo, su categoría y un resumen de recorte, giro, espejo, encuadre, matiz, saturación y luminosidad. El motor comprueba ese resumen antes de renderizar y cambia la semilla si la combinación ya existe. También compara el dHash de las imágenes dentro de cada lote.

Antes de subir un PNG se reserva su nombre completo (cinco caracteres aleatorios, timestamp y semilla) y la combinación fondo + parámetros en `asset_history`. Dos restricciones únicas impiden aceptar duplicados. Una colisión de nombre genera otro prefijo. Los lotes anteriores a la migración conservan sus nombres, pero carecen de los parámetros necesarios para reconstruir su historial de fondos.

Sin red, el generador automático usa las portadas descargadas previamente y el historial disponible en el dispositivo. Si dos dispositivos desconectados generan la misma combinación, al sincronizar solo se acepta la primera. La otra queda local y pendiente. Los fondos personales nuevos requieren conexión para guardarse.

## Cola de publicación

Abre **Biblioteca → Cola de publicación**. El contador indica cuántas imágenes quedan sin usar ni reservar y cuántas has consumido hoy. La gráfica cubre siete días según la zona horaria del dispositivo. La cola usa la biblioteca completa, independientemente de los filtros de la galería, y necesita conexión para coordinar móvil y escritorio.

1. Revisa la **Siguiente recomendada** y su estado de lectura. Toca su miniatura para abrir el PNG. La cola excluye los fondos de los cinco últimos consumos, así que las portadas de afterlive se alternan entre sí. El resto de imágenes evita además las categorías de los tres últimos. Entre las opciones compatibles prefiere el nivel menos reciente y desempata con la fecha de creación más antigua.
2. Cuando uses la imagen, escribe una etiqueta opcional de hasta 80 caracteres y pulsa **Consumir**. El servidor guarda la hora y actualiza la recomendación. Descargar o compartir por sí solo deja la imagen sin consumir. **Últimos consumos** muestra las cinco entradas recientes.
3. Para trabajar en grupo, elige de 1 a 50 imágenes (10 por defecto) y pulsa **Preparar sesión**. Se ensaya la secuencia, se verifica cada PNG por separado y se vuelve a comprobar el orden en el servidor antes de reservarlos juntos. Si se agota una secuencia, el planificador prueba alternativas con un límite de búsqueda. Si la preparación falla, puedes reducir el tamaño o generar otra tanda con portadas distintas.
4. **Descargar sesión** entrega archivos individuales con nombres como `session-1798642800000-01.png`. También puedes descargar uno solo. En móvil, confirma cada archivo en el panel nativo. **Consumir en sesión** marca la primera imagen pendiente, siempre que siga siendo compatible con los consumos de otros dispositivos o sesiones.

Cada reserva dura 24 horas desde su creación. Solo vuelven a estar disponibles las variantes pendientes. La hora de Supabase determina la caducidad, incluso si la app estuvo cerrada. Las imágenes usadas siguen en la galería. Al borrar una imagen se conserva el registro de consumo con su etiqueta y los datos necesarios para la rotación y la gráfica.

Las imágenes sin categoría cuentan como **Sin clasificar**. Para las antiguas que carecen de identificador de fondo se usa el nombre del fondo. Una sesión de diez exige como mínimo cuatro categorías y seis fondos distintos, con suficientes combinaciones compatibles. Cada portada de afterlive cuenta como una categoría propia, de modo que bastan seis portadas. Si generas con menos de seis, la cola puede quedarse sin recomendación hasta que añadas otras. La rotación controla esos identificadores, no la semejanza visual entre dos fotografías distintas.

### Limpieza de las exportaciones

Después de Canvas, [el verificador binario](src/lib/clean.ts) comprueba la firma PNG, el orden y longitud de los bloques y sus CRC. Conserva el flujo comprimido de píxeles y emite solo `IHDR → IDAT → IEND`. En JPEG elimina segmentos APP y comentarios, incluidos datos EXIF, GPS y de software. La limpieza cubre la prueba individual, los lotes, sus miniaturas y los fondos privados guardados.

Los PNG antiguos se normalizan al descargarlos o compartirlos. Los originales ya guardados en Storage quedan intactos. Si el archivo está dañado o necesita una paleta obligatoria, se rechaza la exportación. Los PNG que genera la aplicación usan color directo. El nombre de archivo y la fecha del sistema de archivos son externos al contenido binario.

## Biblioteca y sincronización

Cada variante se guarda en IndexedDB antes de comenzar la subida. La cola trabaja de una en una y guarda el PNG en `images/<UUID>/AAAA-MM/<nombre>.png` y su miniatura privada en `images/<UUID>/AAAA-MM/miniaturas/<nombre>.jpg`. El mes se calcula en UTC. La fila se registra al finalizar ambas subidas. Cada reintento conserva el ID, la ruta y la semilla.

Tras un fallo de red se hacen hasta dos reintentos adicionales. Si la conexión se pierde o los intentos se agotan, la imagen queda con `pending_upload=true`. La cola se reactiva al volver la conexión, al abrir la app con la misma cuenta o al pulsar **Reintentar subida**. Evita borrar los datos del navegador mientras tengas pendientes. Los lotes antiguos de la fase 3 que carecen de esa marca se conservan solo en el dispositivo.

En **Biblioteca** desplázate para cargar grupos de 20, ordenados de más reciente a más antiguo. Los filtros de nivel y fecha se pueden combinar. La fecha corresponde al día local del dispositivo. Abre una miniatura para ver la imagen completa y los metadatos.

- **Descargar PNG** guarda el archivo original. En móvil, si el navegador admite compartir archivos por HTTPS, abre el panel del sistema. Elige la acción de guardar que ofrezca el dispositivo. Si la API no está disponible se inicia la descarga directa.
- **Descargar todas** recorre las páginas con los filtros activos y entrega cada PNG por separado. En escritorio puede hacer falta permitir varias descargas. En móvil cada apertura del panel nativo requiere un toque. Cancelar conserva la imagen actual.
- **Borrar** pide confirmación y elimina el PNG, la miniatura, la fila y la copia local del dispositivo actual. Si se corta la conexión después de borrar los archivos, abre la ficha y vuelve a pulsar **Borrar** para terminar. Las descargas externas y las copias locales de otros dispositivos permanecen en ellos.

## Generar un lote manual

1. Abre **Usar mis fotos** y selecciona de 2 a 5 fondos y un PNG de QR. Puedes arrastrarlos. El lado menor debe medir al menos 1080 px en cada fondo y 300 px en el QR.
2. Si quieres orientar el encuadre y el color, importa una referencia visual. Su proporción, centro de contraste, luminosidad y paleta guían el recorte y los tonos. Sin referencia, el motor analiza cada fondo. No se transfieren personas ni objetos entre imágenes.
3. Selecciona el formato cuadrado de 1080 × 1080 o el vertical de 1080 × 1920. Elige Conservador, Medio, Agresivo o Extreme y de 10 a 20 imágenes por fondo. Por defecto son 15 PNG por fondo en nivel Medio y formato cuadrado. Tres fondos producirán 45 PNG.
4. Pulsa **Generar lote**. La barra avanza después de guardar cada archivo. Mantén abierta la pestaña hasta terminar. Si la cierras, se conservan las variantes ya guardadas.
5. En **Lotes en este dispositivo**, selecciona una miniatura para revisar sus medidas, semilla, fusión y resultados de lectura. Usa **Descargar PNG** para guardar el original. La galería conserva los lotes en el mismo perfil de navegador y dispositivo. Borrar sus datos de navegación puede eliminarlos.

### Cómo interpretar los resultados

El Worker usa OffscreenCanvas, ajusta el recorte al formato y aplica las transformaciones del fondo por separado. La rotación del QR está limitada a 3°. En vertical se sitúa su centro en el tercio central. Si el QR es más alto que los 640 px de esa franja, se centra en su eje vertical.

| Nivel | Ancho del QR con margen | Opacidad | Fusión habitual |
| --- | --- | --- | --- |
| Conservador | 60–70 % | 100 % | Normal |
| Medio | 45–60 % | 85–95 % | Overlay o multiply |
| Agresivo | 44–50 % | 70–85 % | Tinta adaptada a la foto |
| Extreme | 41–49 % | 48–76 % | Tinta adaptada con más transparencia |

En Agresivo y Extreme, el color de la fotografía queda visible entre módulos. El motor ajusta las luces y las sombras de la zona de destino con una transición gradual. Usa tinta oscura en la mayoría de las fotos y tinta clara atenuada sobre fondos casi negros. El archivo independiente del Diseñador conserva su fondo y su paleta. El margen está incluido en el ancho de la tabla, así que el dibujo visible ocupa menos espacio. El PNG importado mantiene su nivel de corrección de errores.

**Legible** indica que jsQR recuperó el contenido original a 250 o 200 px. Cada tamaño se comprueba por separado. Si ambos fallan, el motor aumenta el tamaño, el contraste y la opacidad hasta tres veces dentro del nivel. **Falló** identifica resultados para revisión manual.

**Distancia mínima** compara el dHash de 64 bits del PNG terminado con todos los ya aceptados en ese lote, incluso de otros fondos. La primera variante se guarda inicialmente sin distancia porque todavía no hay otra imagen. Cuando termina el lote y se sincronizan los PNG, se completa su distancia mínima frente al resto del lote. Si solo se llegó a crear una imagen, queda sin comparación. Si la distancia es inferior a 10, hay hasta cinco reintentos con semillas nuevas. Si ninguno alcanza el umbral, **Baja diversidad** identifica la mejor candidata disponible. La semilla permite repetir el procesamiento con los mismos archivos, nivel, dimensiones y motor del navegador.

### Trabajar sin conexión

Inicia sesión con conexión una vez. Cuando cargue el generador, el procesamiento, la verificación y las descargas usan recursos locales. La compilación de producción en HTTPS o localhost también guarda los archivos estáticos para reabrir la página sin red mientras siga vigente la sesión previamente verificada. Se valida de nuevo al recuperar la conexión. Para iniciar una sesión nueva o renovar una caducada se necesita conexión. La versión de desarrollo requiere que el servidor local esté activo para abrir o recargar la página.

La aplicación no incluye fotos de fondo. Para generar tandas automáticas sin red, abre antes la galería de afterlive o genera una tanda con conexión. Las portadas que se hayan mostrado o usado quedan guardadas en el dispositivo.

### Muestras y pruebas

| PNG | QR con margen | Luminancia y fusión | Distancia mínima | 250 / 200 px |
| --- | --- | --- | --- | --- |
| [Medio, cuadrado](muestras/76747-1796974219008-1278365579.png) | 618 px (57,2 %) | 89,8 · overlay | 23 bits | Sí / Sí |
| [Agresivo, vertical](muestras/f86df-1796974228269-4178664409.png) | 515 px (47,7 %) | 67,7 · normal | 12 bits | Sí / Sí |

Los [datos de las muestras](muestras/metricas.json) incluyen las semillas, los hashes, las lecturas y los tiempos medidos en Chrome. Para las dos muestras, también se comprobó la distancia contra las otras 14 variantes del lote completo. Ambas devuelven «Generador QR» en las dos escalas. La lectura con una cámara física puede variar.

## Crear una imagen de prueba

Selecciona **Prueba individual** para usar la composición fija de la fase 2.

1. Arrastra o selecciona entre **2 y 5 fondos** de al menos 1080 px en su lado menor. Toca una miniatura para elegir el fondo que quieres probar.
2. Importa **un PNG de QR** de al menos 300 px de ancho y alto, con módulos oscuros sobre blanco o transparencia. Puedes usar el [QR sintético de prueba](tests/fixtures/qr.png), que codifica el texto «Generador QR».
3. Pulsa **Generar prueba**. La app recorta el fondo al centro sin estirarlo. El QR ocupa 594 px de los 1080 px de ancho. Se conserva el contraste con una zona silenciosa del 9 % a cada lado del código recortado. Si la luminancia media bajo el QR es menor que 128, los módulos quedan blancos sobre negro. En los demás casos quedan negros sobre blanco.
4. Revisa el resultado y pulsa **Descargar PNG**. El aviso «Descargada OK» indica que la página solicitó la descarga al navegador. El navegador decide dónde se guarda. Cambiar de fondo o de QR descarta la vista previa anterior.

**Legible** indica que jsQR pudo leer la composición reducida a 250 px de ancho. Si falla, la app prueba con 275, 300 y 325 px y muestra la diferencia respecto de 250 px. Aunque una ampliación funcione, el estado original sigue siendo **Falló**. Esta medición no garantiza la lectura con todas las cámaras.

Puedes abrir el [PNG de prueba descargado desde la app](muestras/prueba-1080.png). Se generó con el fondo del login y el QR sintético. Para revisar el resultado con un teléfono, muestra la imagen en otra pantalla y escanéala.

## Conectar una cuenta real

### 1. Preparar el proyecto y la cuenta

1. Crea un proyecto dedicado en el [panel de Supabase](https://supabase.com/dashboard). Habilita correo y contraseña en **Authentication**. Desactiva **Allow new users to sign up** y **Allow anonymous sign-ins** en la [configuración de acceso](https://supabase.com/docs/guides/auth/general-configuration).
2. En **Authentication → URL Configuration** indica como **Site URL** el origen donde abrirás la invitación, por ejemplo `http://localhost:5173` durante la configuración local. Comprueba que coincide con la dirección de Vite. Para el despliegue se usará `https://qr.pecesito67.com`.
3. En **Authentication → Users → Add user → Invite user**, invita a la cuenta propietaria. Copia su **User UID**. Si la cuenta ya existe en el proyecto, usa su UID. Espera a completar los pasos 2 y 3 de abajo antes de abrir la invitación.

### 2. Aplicar el esquema y las políticas

En **SQL Editor** ejecuta [01-owner.sql](supabase/01-owner.sql). Autoriza a la cuenta una sola vez sustituyendo el marcador por el UID de Auth en el editor privado.

```sql
insert into public.qr_owner (user_id) values ('TU_UUID'::uuid);
```

Ejecuta en orden [02-generations.sql](supabase/02-generations.sql), [03-cloud.sql](supabase/03-cloud.sql), [04-express.sql](supabase/04-express.sql) y la [migración de la cola de publicación](supabase/migrations/20261230155952_publication_queue.sql). Aplica solo los scripts pendientes antes de actualizar la web. Usa un proyecto dedicado para evitar reutilizar buckets ajenos. El tercer script añade `owner_id`, crea el bucket privado `images` y establece los índices de paginación.

Para **afterlive**, aplica también la [migración del catálogo](supabase/migrations/20261231023429_private_qr_covers.sql) y despliega la [función privada](supabase/functions/qr-covers/index.ts) desde la raíz con `npx supabase functions deploy qr-covers --project-ref TU_PROYECTO`. Conserva la verificación JWT. La función consulta PostgREST con la sesión de quien ha entrado y la clave pública del proyecto. La tabla `qr_covers` guarda identificadores, posiciones y preferencias. Solo el titular puede consultarla y cambiar el estado. Las portadas y el índice de la cuenta no forman parte de los archivos de GitHub Pages. En una instalación vacía usa **Actualizar** para incorporar las páginas siguientes.

Después aplica la [migración de favoritas y del diseñador](supabase/migrations/20261231035454_designer_and_favorites.sql). Mantiene las selecciones, permite al titular actualizar sus estrellas y añade los campos de estilo en `generations`. Los contadores de `qr_styles` se actualizan al insertar o borrar una imagen. Reintentar una subida con el mismo identificador conserva el recuento. Los lotes originales dejan los campos de diseño vacíos.

A continuación ejecuta una vez la [migración de Mis QR y Extreme](supabase/migrations/20270102060216_saved_qr_and_extreme.sql). Crea el bucket privado `qr-imports`, restringido a PNG del titular, y la tabla `qr_imports` con el nombre, la fecha y la huella SHA-256 de cada original. Amplía la validación de niveles y marca con `qr_legacy` las composiciones anteriores a esta migración para su recuperación.

Por último ejecuta la [migración de la cola para afterlive](supabase/migrations/20270102120000_queue_afterlive.sql) antes de publicar la web que genera solo con portadas. Todas comparten la categoría `afterlive`, y con la regla anterior la cola se queda sin recomendación tras consumir la primera. Redefine `qr_private.plan` y `qr_private.eligible` para alternarlas por portada. No cambia tablas, datos ni permisos, y repetirla no tiene efectos. **Está pendiente de aprobación.** No la ejecutes en producción sin el visto bueno del titular.

La migración inicial de la cola se ejecuta una sola vez. Mantén `qr_private` fuera de los esquemas expuestos por la API. Sus tablas de reservas e historial tienen RLS. La función `public.qr_publication_queue` se ejecuta con los permisos del usuario autenticado, comprueba que sea el titular y serializa las operaciones de su cuenta. Las reservas vencidas se excluyen de inmediato y se purgan en la siguiente escritura, sin necesidad de tareas programadas.

El cuarto script habilita RLS en `backgrounds`, `asset_history` y `asset_usage`. Crea el bucket privado `backgrounds` y restringe los archivos JPEG a la carpeta del titular. Añade `asset_id`, `categoria`, `params_key` y `batch_id` a `generations`. El disparador confirma la reserva e incrementa los usos solo al insertar una variante. Los reintentos y las actualizaciones de distancia conservan los contadores.

| Recurso | Acceso efectivo |
| --- | --- |
| `public.qr_owner` | Admite un único titular. El usuario autenticado puede leer su autorización. Solo un administrador puede asignarla. |
| `public.generations` | SELECT, INSERT, UPDATE y DELETE requieren `owner_id = auth.uid()` y la cuenta autorizada. Los registros nuevos deben llevar una ruta PNG del titular. |
| `storage.objects` | En `images` se exige `owner_id = auth.uid()::text`, la cuenta autorizada y una ruta válida bajo su UUID. Se restringe el acceso anónimo incluso si existe otra política permisiva. |

Las seis políticas originales se reparten entre [la autorización del titular](supabase/01-owner.sql) y [las cinco políticas de la tabla y Storage](supabase/03-cloud.sql). Las [políticas adicionales de Express](supabase/04-express.sql) se aplican al catálogo privado y al historial. Consulta la [guía de RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) y la documentación de [pertenencia de los objetos](https://supabase.com/docs/guides/storage/security/ownership). Las peticiones de Storage emplean el JWT de la sesión. La app descarga los blobs de forma autenticada.

### 3. Configurar Vite

Copia [.env.example](.env.example) a `.env` o `.env.local`. Completa ambas variables con la URL del proyecto y su [clave pública de cliente](https://supabase.com/docs/guides/getting-started/api-keys).

```dotenv
VITE_SUPABASE_URL=https://TU_PROYECTO.supabase.co
VITE_SUPABASE_ANON_KEY=TU_CLAVE_PUBLICA
```

Usa la clave `anon` o la clave publicable equivalente. Solo se necesita la clave pública de cliente. Vite incluye las variables `VITE_*` en la aplicación descargada, por lo que los permisos dependen de Auth y RLS. Git ignora los archivos `.env`, `.env.local` y el resto de variantes del entorno. El único archivo de ejemplo versionado tiene ambos valores en blanco.

Ejecuta `npm run dev` o reinícialo tras cambiar variables. Abre la invitación en el dispositivo que ejecuta la app y define tu contraseña. **Mantener la sesión iniciada** está marcado por defecto. Si se desmarca, la sesión queda en la pestaña actual. La app vuelve al login si la sesión expira sin renovarse. Cerrar la sesión en un equipo mantiene las de los demás.

### Si el enlace ya se usó o venció

1. En la pantalla de acceso, pulsa **Crear o recuperar contraseña**. Si ves **Solicita un enlace**, ya estás en el formulario correcto.
2. Introduce el mismo correo de la invitación y pulsa **Enviar enlace** una sola vez. El registro público sigue cerrado.
3. Abre el mensaje más reciente de Supabase. Si usas `localhost`, ábrelo en el equipo donde se ejecuta Vite. Pulsa **Reset Password** y, en **Crea tu contraseña**, elige una contraseña propia del generador y pulsa **Guardar contraseña**. Los enlaces son de un solo uso. Nunca compartas el enlace ni la contraseña.

## Publicar en GitHub Pages

**Activa el despliegue solo después de aprobar la publicación.** Mientras tanto, puedes comprobar la web en local con `npm run build` y `npm run preview`. El repositorio y los archivos estáticos de Pages son públicos. Supabase Auth, las políticas RLS y el bucket privado protegen las imágenes y los datos de la cuenta.

### 1. Secrets de GitHub

En [Settings → Secrets and variables → Actions](https://github.com/Josephvl07/generador-qr/settings/secrets/actions) pulsa **New repository secret** dos veces. Usa los siguientes nombres exactos y guarda cada valor con **Add secret**.

| Nombre | Valor |
| --- | --- |
| `VITE_SUPABASE_URL` | URL HTTPS del mismo proyecto de Supabase |
| `VITE_SUPABASE_ANON_KEY` | Clave pública del cliente del mismo proyecto |

El [workflow de publicación](.github/workflows/deploy.yml) pasa los dos valores al paso que ejecuta `npm run build`. Si cambias alguno, el cambio se verá tras la siguiente compilación y publicación. Nunca uses una clave `service_role`, una clave `sb_secret_…`, credenciales de inicio de sesión o la contraseña de Postgres en variables de Vite. Consulta la [guía de secretos de GitHub Actions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).

### 2. Activar Pages y asociar el subdominio

1. En [Settings → Pages](https://github.com/Josephvl07/generador-qr/settings/pages), abre **Build and deployment** y selecciona **GitHub Actions** en **Source**. Comprueba que el repositorio permite ejecutar las acciones oficiales de GitHub.
2. En **Custom domain** escribe `qr.pecesito67.com` y pulsa **Save**. Hazlo antes de apuntar el DNS a GitHub. Vite usa [`base: '/'`](vite.config.ts) y copia [`public/CNAME`](public/CNAME) a `dist/CNAME`. Con un flujo personalizado de Actions, GitHub toma el dominio de **Settings → Pages**, así que también hay que guardarlo allí.
3. En el proveedor DNS de `pecesito67.com`, crea este registro. La plantilla del destino es `TU-USUARIO.github.io`. Usa solo el nombre de host, sin protocolo, barra ni nombre del repositorio.

   | Tipo | Nombre | Destino para esta cuenta | TTL |
   | --- | --- | --- | --- |
   | CNAME | `qr` | `Josephvl07.github.io` | Automático |

   Si usas Cloudflare, selecciona **Solo DNS** durante la validación. En PowerShell, comprueba que `Resolve-DnsName qr.pecesito67.com -Type CNAME` devuelve `Josephvl07.github.io`. Consulta la [guía de subdominios de GitHub Pages](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site#configuring-a-subdomain).

### 3. Publicar y comprobar el acceso

1. Tras la aprobación, sube los cambios a `main`. Cada **push a main** inicia el [flujo de GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages). Con Node.js 24 ejecuta `npm ci` y `npm run build`, comprueba `dist/index.html` y `dist/CNAME`, y publica solo `dist/`. Revisa los trabajos **build** y **deploy** en [Actions](https://github.com/Josephvl07/generador-qr/actions/workflows/deploy.yml).
2. Cuando GitHub valide el DNS y emita el certificado, marca **Enforce HTTPS** en **Settings → Pages**. Comprueba que `https://qr.pecesito67.com/` abre el login sin advertencias del navegador.
3. En Supabase, abre **Authentication → URL Configuration**. Cambia **Site URL** a `https://qr.pecesito67.com` y agrega `https://qr.pecesito67.com/` a **Redirect URLs** para los enlaces de recuperación. Si sigues probando en local, añade también la raíz exacta de Vite, por ejemplo `http://localhost:5173/`. Usa [direcciones de retorno exactas](https://supabase.com/docs/guides/auth/redirect-urls) sin fragmentos ni comodines en producción.
4. Abre el sitio en una ventana privada. Inicia sesión con el correo y la contraseña de la cuenta registrada en `qr_owner`. Comprueba en el celular que puedes abrir **Biblioteca** y descargar un PNG ya sincronizado.

La navegación usa fragmentos (*hash routing*) como `/#generador` y `/#biblioteca`. Al recargar un enlace, Pages recibe la ruta `/` y la aplicación abre la sección elegida tras validar la sesión. Para compartir un acceso a la biblioteca usa `https://qr.pecesito67.com/#biblioteca`.

## Verificación

- Las pruebas de cola ejecutan las políticas y la función SQL real en PGlite. Comprueban que con solo portadas de afterlive siempre hay una siguiente sin repetir las cinco últimas, y que las demás categorías conservan su descanso. Playwright comprueba la preparación, descarga, recuperación tras recargar y consumo de diez archivos, la reposición con el generador automático y la cancelación en móvil. [Las pruebas binarias](tests/clean.spec.mjs) inspeccionan los bloques y sus CRC, comparan los bytes comprimidos y verifican las miniaturas JPEG.

- Las pruebas del generador automático procesan tres tandas de 20 PNG con un único QR, fuerzan una colisión de nombre y simulan la pérdida de una confirmación. También comprueban el descanso de las portadas, la generación sin red con las que ya están guardadas, la puntuación de regiones oscuras y la lectura a 250 y 200 px sobre portadas y fotos reales con el QR al 55 %. Otra prueba confirma que la compilación solo incluye la foto de la pantalla de acceso.
- `npm run build` comprueba los tipos y genera la web estática en `dist/`.
- `npm run preview` sirve esa compilación.
- `npm test` ejecuta las migraciones en PostgreSQL en memoria con PGlite y prueba la aplicación en Playwright. Usa un servidor aislado en el puerto 5197 con respuestas de Auth, Storage y PostgREST simuladas. En Windows se usa Chrome instalado. En otros sistemas ejecuta `npx playwright install chromium` una vez.
- Para verificar el ciclo real sin guardar tu contraseña, inicia sesión en la aplicación con `npm run dev` y abre `/tests/verificar.html` en el mismo navegador y origen local. Pulsa **Generar tres variantes de prueba**. La prueba utiliza el motor de la aplicación en nivel Medio, interrumpe los tres intentos de subida del tercer PNG, comprueba el pendiente en IndexedDB y recarga la página. Tras la sincronización verifica las filas, los originales, las miniaturas y el SHA-256 del primer PNG descargado. **Borrar solo la segunda variante de prueba** elimina esa variante y deja las otras dos en la biblioteca. Esta página se excluye de la compilación de producción.
- El script opcional `tests/live-supabase.mjs` también prueba el bloqueo anónimo. Para ejecutarlo, configura las dos variables públicas en `.env.local` junto a `QR_TEST_EMAIL` y `QR_TEST_PASSWORD` **solo durante la prueba**. Ejecuta `node --env-file=.env.local tests/live-supabase.mjs` y retira las dos variables de prueba. El script usa la sesión del titular, sube y descarga un PNG de prueba y borra exclusivamente sus datos temporales.

La suite local cubre la creación y lectura de PNG, los lotes de 15 por formato, la comparación de hashes, el ciclo de tres imágenes, los reintentos y el vencimiento de sesión. Comprueba además la paginación con fechas idénticas y las descargas individuales y múltiples. La prueba de Web Share simula la API del teléfono.

## Imágenes de ejemplo

La fotografía de [costa](tests/fixtures/costa.webp) se generó con la herramienta integrada de imágenes. Se preparó a 1080 × 1620 px en WebP como segundo fondo para pruebas.

<details>
<summary>Prompt del fondo costero</summary>

```text
Use case: photorealistic-natural. A vertical (portrait 2:3) full-bleed professional aerial travel photograph of a remote tropical coast in late afternoon from directly above. A winding scalloped white foaming wave runs diagonally along the far left, separating a thin slice of golden sand on the left from luminous turquoise and deep teal translucent sea. In the upper right a small white catamaran sailboat floating, with a long delicate shadow, tiny compared to the ocean. At the bottom left are dark weathered crags lit by the sun, glints on the water. Keep the broad central part of the frame entirely open mid-toned jade-teal water with only very subtle shallow ocean floor color variations, natural photographic fine ripples, even and calm in the middle. Varied textures, organic and cinematic, warm summer light, clear analog film aesthetic. No text, QR code, frame, buildings, people, illustrations or overlays.
```

</details>

Las [diez fotografías de prueba](tests/fixtures/fotos) tienen licencia CC0 y no forman parte de la aplicación. Consulta [su procedencia](docs/fondos.md).

La [ilustración de la pantalla de acceso](src/assets/atardecer.webp) se generó con la herramienta integrada de imágenes y se guardó en WebP. El [QR de muestra](src/assets/muestra.svg) es decorativo y contiene el texto «Generador QR». No abre enlaces ni da acceso a la cuenta.

<details>
<summary>Prompt de la ilustración</summary>

```text
Use case: stylized-concept
Asset type: full-bleed tall photographic art print for the side panel of a private creative image tool. Portrait orientation, aspect ratio 4:5.
Create a striking, sumptuous film photograph of an endless sea of layered mountain ridges at sunset, rich red vermilion and burnt coral, soft peach sky, plum shadows and near-black evergreen forest silhouettes. A perfectly round soft pale buttery yellow setting sun, not overexposed, floating in the open coral sky at x=67%, y=22% of the image, about 13% of the IMAGE WIDTH in diameter. A very small handful of graceful distinct tiny flying bird silhouettes at the upper left above the hills. Atmospheric perspective like the velvety soft haze of Japanese landscape prints but with the detailed naturalism of fine-art telephoto landscape photography on vintage analog film. A few wispy pink high clouds. The distant mountain horizon begins about 33% down the frame. Beautiful diagonal rolling ridgelines alternate rhythmically from each side, fading into mist, the ridges go from glowing orange-red to deep warm dark aubergine and charcoal as they approach the viewer, becoming quite dark at center and darkest at bottom. The lower fifth features tactile individual pine trees silhouetted on a steep slope up the right edge, a few at lower left, treetops lit by red mist, varied sizes, lush and deep. Tasteful fine visible 35mm grain and a subtle atmospheric glow around the sun. Strong simple composition, serene and vivid, premium art direction. The central region should be mid-tone warm mountains, with no distracting features. Edge to edge image only. Absolutely no text, UI, lines, QR codes, boxes, lettering, numbers, graphics, frames, people, buildings, roads, paths, rivers, water or borders.
```

</details>
