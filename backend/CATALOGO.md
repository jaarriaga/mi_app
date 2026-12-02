# Catálogo almacenado y actualización diaria controlada

`npm start` ejecuta el servidor web y **nunca inicia el actualizador del catálogo**.
Flutter solo descarga el catálogo guardado mediante `GET /services/catalog` autenticado.
No existe una ruta HTTP de actualización remota. El botón Actualizar sincroniza esa
copia con SQLite del teléfono. Entrar a categorías, abrir productos, cotizar o comprar
no solicita `getProductList.do`, incluso si el catálogo está vencido o ausente.
Los logos conservan su flujo independiente: pueden descargar PNG, pero no catálogo.

## Persistencia e importación sin red

- Nueva base independiente: `backend/data/gestopago-catalog.sqlite`.
- Esquema propio versión 1: `src/db/migrations/001_catalog.sql`.
- No modifica `digital.sqlite`, sus versiones 1/2, pedidos, pagos, idempotencia o las
  tablas SQLite de Flutter. No requiere activar `DIGITAL_SCHEMA_V2_APPROVED`.
- La primera lectura o `npm run catalog:status` importa una sola vez el snapshot completo,
  todos sus campos, la fecha original, los intentos anteriores y `retryAt` desde
  `backend/data/gestopago-catalog.json`. El archivo original **no se escribe ni se elimina**.
- La importación usa una transacción y verifica integridad y claves foráneas antes de
  confirmar. Un JSON dañado falla de forma cerrada; nunca se reemplaza por una caché
  vacía ni se descarta su cuota. Corregir el origen permite volver a intentar la importación.
- Un marcador con hash SHA-256 impide reimportar y duplicar información al reiniciar.
- Las actualizaciones exitosas agregan versiones completas. XML inválido, vacío,
  incompleto o con código distinto de `01` conserva el catálogo anterior.
- Las lecturas consultan SQLite nuevamente: otro proceso ve una actualización ya
  confirmada sin reiniciar ni confiar en una copia en memoria.
- El backend informa `fetchedAt`, `stale`, `source=backend-cache`, el último resultado y
  `nextRemoteUpdateAllowedAt`. `syncAfter` solo indica cuándo volver a descargar del
  backend (15 minutos), nunca autoriza una consulta remota.

```powershell
cd "C:\Users\EL BETO\mi_app\backend"
npm run catalog:status
```

Este comando es local y no lee credenciales ni crea clientes HTTP. La primera ejecución
puede crear/importar la base. Después muestra cantidad de productos, fechas, cantidad de
intentos, último intento e integridad. No imprime productos, tokens o contraseñas.
Los resultados de intentos antiguos se registran `IMPORTED/LEGACY_RESULT_UNKNOWN`:
el archivo anterior no guardaba su respuesta y no se inventa un resultado exitoso.

## Configuración para revisar, no activada automáticamente

Solo se agregaron valores sin secretos a `.env.example`. El `.env` real no se modifica.

```dotenv
GESTOPAGO_CATALOG_UPDATER_ENABLED=false
GESTOPAGO_CATALOG_TIMEZONE=America/Mexico_City
GESTOPAGO_CATALOG_UPDATE_TIME=04:00
```

El horario es `HH:mm` y la zona debe ser IANA válida. Tras revisar y decidir habilitarlo,
el operador cambia el indicador a `true` en su entorno y ejecuta **por separado**:

```powershell
npm run catalog:worker
```

No ejecutar ese comando para comprobar la navegación en Flutter. Sin el indicador `true`,
el proceso solo informa que está deshabilitado y termina. El bootstrap reutiliza la
configuración existente de certificados Windows, sin desactivar TLS.

Con el indicador activo, el proceso programa un horario **futuro**, nunca una actualización
inmediata al iniciar/reiniciar ni una recuperación en lote de días perdidos. El siguiente
intento ocurre después del horario programado y del límite persistente de 24 horas.
El control mide conservadoramente desde el final del intento anterior; por eso la hora
efectiva puede desplazarse unos segundos. Un proceso interrumpido retiene además una
ventana conservadora de un minuto. Cambiar zona, perfil, credenciales o reiniciar no
reinicia la cuota. El índice por día local también impide duplicar en días de 25 horas.

## Reserva, fallos y concurrencia

1. `BEGIN IMMEDIATE` verifica el último intento global y la fecha local, y confirma
   una reserva única **antes** de autenticar o acceder al proveedor.
2. El actualizador autentica con el cliente existente. Solo permite despachar una vez
   desde esa reserva y antes de un minuto; una autenticación detenida no puede enviar
   una solicitud horas después.
3. El cliente envía un único GET al catálogo. **No reintenta** por timeout, errores HTTP,
   autenticación o token expirado. Un rechazo `EXPIRED` invalida el token para un intento
   futuro; no repite la solicitud ni renueva dentro del intento rechazado.
4. Se conserva inicio, despacho, final, zona, fecha local, estado, HTTP, código XML de
   dos dígitos y error sanitizado. No se guarda XML crudo, texto reflejado del proveedor,
   cabeceras, tokens, contraseñas ni cuerpos de autenticación.
5. Una respuesta válida y completa actualiza el catálogo y el intento en una transacción.
   Los errores conservan los productos anteriores y consumen el intento de ese día.
6. Una reserva interrumpida no se reenvía ni se libera para repetir. Después de la
   ventana de seguridad y 24 horas puede crearse un **nuevo** intento del siguiente día;
   la reserva anterior queda como incierta en auditoría.

La cuota es global al archivo SQLite, sin dividirla por usuario, perfil o contraseña.
Todos los procesos deben compartir **el mismo archivo en disco local**. No ejecutar
copias del proyecto con bases distintas para la misma cuenta/IP. Para varios servidores
se necesitaría coordinación central; SQLite local no garantiza un límite entre nodos.
Postman y otras aplicaciones con la misma IP están fuera de este contador. No usar
consultas externas durante esta verificación. Respaldar la base junto con su historial;
eliminarla o restaurar un respaldo antiguo puede perder reservas recientes.

## Verificar navegación sin consultar Gestopago

1. Detener el backend antiguo y arrancar el código actualizado con `npm start`.
2. Mantener deshabilitado y sin ejecutar `catalog:worker`.
3. Ejecutar `npm run catalog:status` y anotar `attempts` y `lastAttempt`.
4. En Flutter, entrar y salir repetidamente de Servicios y categorías. Pulsar Actualizar
   varias veces. Abrir las opciones de compra DEMO: un catálogo vencido debe bloquear
   la cotización, no actualizarse automáticamente.
5. Ejecutar nuevamente `npm run catalog:status`: los intentos y su última fecha deben
   permanecer idénticos. Puede haber tráfico de imágenes, nunca `getProductList`.
6. Reiniciar el servidor y repetir: sigue sin reservar ni enviar consultas de catálogo.

No es necesario crear una orden PayPal, capturar pagos, ejecutar `sendTx` o `confirmTx`.

## Pruebas sin proveedores

`npm test` bloquea red externa y usa SQLite temporal. `catalog.test.js` cubre importación
de 901 productos, reversión, integridad, cuatro procesos concurrentes, conexiones,
reinicios, reservas interrumpidas, token expirado, HTTP, desconexiones, código `05`, XML
inválido/parcial, zona horaria, cambio de fecha/reloj, múltiples usuarios y arranque sin
consultas. Las pruebas de PayPal, sendTx y confirmTx conservan transportes falsos.

Validación de esta entrega: 113 pruebas Node y 55 Flutter aprobadas. El análisis Flutter
conserva siete avisos informativos anteriores, sin errores ni avisos nuevos. Se validó
primero una importación temporal del catálogo local real, y después se importaron sus
901 productos a la nueva base con integridad correcta, fechas/campos originales e
intentos conservados. Se verificó el hash del JSON original sin cambios. No se abrió
la base de compras digitales ni se hicieron solicitudes reales a proveedores.

## Archivos de esta corrección

Nuevos:

- `src/repositories/gestopago_catalog.js`: persistencia, importación y reservas SQLite.
- `src/db/migrations/001_catalog.sql`: esquema independiente del catálogo.
- `src/services/gestopago_catalog_updater.js`: actualizador y programación futura.
- `scripts/catalog_worker.js`: proceso remoto separado y optativo.
- `scripts/catalog_status.js`: comprobación local sin red.
- `catalog.test.js`, `testing/catalog_process.js`: pruebas y fixture entre procesos.
- `CATALOGO.md`: configuración y procedimiento de verificación.

Modificados:

- `src/services/gestopago_catalog.js`: lector local sin cliente HTTP.
- `src/services/gestopago_client.js`: catálogo sin reintentos y con reserva obligatoria.
- `src/routes/services.js`: ruta de lectura local.
- `src/services/digital_orders.js`: cotizaciones DEMO y simuladas solo desde almacenamiento.
- `server.js`, `start.js`, `package.json`, `.env.example`: separación de procesos,
  comandos y configuración inactiva por defecto; certificados conservados.
- `gestopago.test.js`, `gestopago_token.test.js`, `demo.test.js`, `digital.test.js`,
  `login.test.js`, `logos.test.js`: contratos y fixtures actualizados.
- `../lib/services/gestopago_service.dart`, `../lib/screens/servicios_page.dart`:
  sincronización local y mensajes para catálogos vencidos o ausentes.
- `../test/gestopago_test.dart`: botón repetido, navegación y rutas al backend local.
- `README.md`, `SERVICIOS.md`, `GESTOPAGO_DEMO.md`, `COMPRAS_DIGITALES.md`: documentación.

El `.env` real y el JSON original no se modificaron. `data/gestopago-catalog.sqlite`
es un dato local generado, excluido de Git junto con sus archivos WAL/SHM.
