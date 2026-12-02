# Servicios GestoPago/PuntoRed

La integración agrega **Servicios** inmediatamente después de **Ver productos** en el menú de usuario. Primero se muestran las categorías en mosaicos de **tres columnas**, cada uno con el logo de un servicio activo de esa categoría. Al seleccionar un mosaico se abre su lista de productos, con búsqueda y filtro por proveedor; desde ahí se accede al detalle e instrucciones. No hay endpoints ni acciones de pagos, recargas, validación de referencias, captura de recibos o consulta del saldo comercial.

El catálogo no contiene imágenes específicas de categorías. Para representarlas se elige el servicio del producto activo con menor `idProducto` de cada categoría y se obtiene su PNG por `idServicio`. Se reutiliza la misma caché de logos entre mosaicos, productos y detalle. La pantalla permite buscar categorías y conserva tres columnas con alturas adaptadas al tamaño del texto. El cambio solo afecta Flutter y una consulta SQLite; no requiere modificar el esquema ni reiniciar el backend.

## Configuración

El backend Express existente atiende PayPal y Servicios en el mismo puerto. En `backend/.env`, **agrega** estas variables sin reemplazar las credenciales PayPal existentes:

```dotenv
GESTOPAGO_BASE_URL=https://gestopago.portalventas.net/sistema
GESTOPAGO_DISTRIBUIDOR_ID=TU_ID_DISTRIBUIDOR
GESTOPAGO_CODIGO_DISPOSITIVO=TU_CODIGO_DISPOSITIVO
GESTOPAGO_PASSWORD=TU_PASSWORD
GESTOPAGO_API_KEY=
PORT=3000
```

`GESTOPAGO_API_KEY` se completa únicamente si PuntoRed te proporcionó una API key. Se envía en autenticación y catálogo cuando está configurada. No pegues el token de GestoPago en Flutter ni en el código: el backend obtiene y renueva un token opaco. `.env` y `backend/data/` ya están ignorados por Git.

Desde la raíz, en PowerShell:

```powershell
cd .\backend
npm install
npm start
```

Si el backend ya estaba ejecutándose, detén su instancia en su terminal con Ctrl+C y vuelve a iniciar para cargar el código nuevo. `/health` confirma el arranque; no confirma las credenciales de GestoPago.

En otra terminal, desde la raíz:

```powershell
flutter pub get
flutter run --dart-define-from-file=app_config.local.json
```

Servicios usa el backend configurado en `PAYPAL_BACKEND_URL`. Si necesitas una URL distinta, añade `SERVICES_BACKEND_URL` a `app_config.local.json`. Android Emulator: `http://10.0.2.2:3000`; dispositivo físico: la IP accesible de tu PC. Para release se exige HTTPS. Los certificados TLS de GestoPago se verifican; `npm start` conserva el mecanismo existente de confianza de Windows.

## Acceso privado al catálogo

Servicios se autoriza automáticamente al completar el **inicio de sesión por correo existente**. No hay diálogo de activación, códigos personales ni pasos extra dentro de Servicios.

1. Flutter valida la contraseña en la base SQLite existente.
2. `POST /auth/login-code` genera un desafío y el backend envía el código de inicio de sesión al correo de la cuenta. No devuelve el código por HTTP.
3. `POST /auth/verify-code` verifica el código de 6 dígitos, con vigencia de 5 minutos y máximo de 5 intentos. El código solo se puede usar una vez.
4. El servidor entrega una sesión opaca con permiso exclusivo `catalog:read`, válida durante 12 horas. Flutter comprueba correo, ID local y permiso antes de activar la sesión local y conservar la autorización en memoria.
5. Servicios utiliza esa sesión y carga el catálogo automáticamente. Salir de la pantalla y volver a entrar conserva el acceso. Cerrar sesión borra el acceso local y solicita su revocación en el servidor; reiniciar la app vuelve al inicio de sesión normal.

Para el correo se usan `SMTP_USERNAME` y `SMTP_PASSWORD` de `backend/.env`. Si ambas están ausentes, en desarrollo se reutilizan las mismas variables de `../app_config.local.json`, que ya existe y está ignorado por Git. No se copian contraseñas al código ni se muestran en registros. En despliegues configura las dos variables en el servidor. El transporte Gmail mantiene TLS y utiliza [Nodemailer](https://nodemailer.com/smtp).

En este equipo se comprobó que el preset Gmail de Nodemailer agotaba el tiempo de conexión. Se utiliza la resolución IPv4 del sistema y el puerto 587 con STARTTLS obligatorio; el certificado se valida con el nombre `smtp.gmail.com` aunque la conexión use la IP resuelta. La autenticación SMTP real se verificó correctamente con esta configuración, sin enviar correos de prueba. Los errores SMTP se registran únicamente con códigos permitidos y estado numérico, sin mensajes originales que puedan contener datos privados.

Si el backend está desconectado, el login conserva la verificación local anterior y Servicios permite consultar el catálogo guardado. Para obtener acceso remoto después de esa sesión local, vuelve a iniciar sesión cuando el servidor esté disponible. No se usan códigos personales como alternativa. Un backend anterior produce un mensaje para reiniciarlo; un tiempo de espera no dispara un segundo correo con otro código.

La identidad del servidor es el correo verificado; el ID SQLite solo vincula la sesión con la instalación que la solicitó. Los IDs locales pueden repetirse entre dispositivos y no se usan como identidad global ni como prueba de permisos de administrador. Los usuarios, contraseñas y roles de la tienda siguen en SQLite. La sesión remota solo autoriza el catálogo, sin acceso a pedidos privados, administración o transacciones. Una futura migración de esas funciones requiere autenticación y roles centralizados.

El servidor conserva únicamente hashes de sesiones y datos de alcance/vencimiento en `backend/data/login-sessions.json`, excluido de Git. Los desafíos quedan en memoria; un reinicio durante la verificación requiere iniciar sesión nuevamente. Los límites de correo son 1 solicitud por minuto y 3 por 10 minutos por correo, además de límites por IP; se aplican por instancia de Node. Las sesiones verificadas sobreviven al reinicio del backend hasta su vencimiento. Para varias instancias se necesita un almacén central de sesiones, desafíos y límites.

Endpoints del backend:

| Endpoint | Función |
| --- | --- |
| `POST /auth/login-code` | Envía el código de inicio de sesión al correo. |
| `POST /auth/verify-code` | Verifica el código y entrega una sesión de consulta. |
| `POST /auth/logout` | Revoca la sesión Bearer. |
| `GET /services/session` | Valida la sesión Bearer y devuelve el usuario local y permiso. |
| `GET /services/catalog` | Lee exclusivamente el catálogo SQLite del backend con sesión Bearer. Nunca consulta GestoPago. |
| `GET /services/logos/:idServicio.png` | Entrega el PNG del proveedor, con la misma sesión Bearer. |

Los accesos manuales previos del servidor se conservan solo por compatibilidad administrativa; no aparecen ni se solicitan en Flutter.

Se rechazan anónimos (401), permisos insuficientes (403) y exceso de solicitudes (429, `Retry-After`). Se limitan a 30 solicitudes por minuto por IP e identidad verificada. Se usa `Cache-Control: private, no-store`. Los errores son códigos seguros; los registros contienen cantidades y códigos, sin tokens, contraseñas, cuerpos de autenticación ni URLs con secretos.

## Logotipos por proveedor

La sección [getServiceLogo de PuntoRed](https://documenter.getpostman.com/view/19876210/Uz5MFtdn#567b7d54-ad11-4f4d-a978-737f469f8257) define `GET https://gestopago.portalventas.net/sistema/images/gestopago/servicios/{idServicio}.png`. Se utiliza `idServicio`, no `idProducto`: los productos del mismo proveedor comparten imagen. El backend envía el Bearer de GestoPago y `X-API-Key` solo si está configurada, con el mismo cliente autenticado que consulta el catálogo. Una respuesta `403 + EXPIRED` renueva el token una sola vez, sin descartar renovaciones hechas por otra descarga simultánea.

Flutter muestra una miniatura de 56 px en cada fila y el mismo logo de 144 px en el detalle, con proporción original sobre fondo blanco. Las descargas pasan por el backend; el token de GestoPago nunca se envía a Flutter. Se descargan al aparecer en la lista, compartiendo las solicitudes por ID. Solo se aceptan IDs presentes en el catálogo del servidor, sin volver a consultar `getProductList` para buscar un logo.

El servidor conserva los PNG en `backend/data/gestopago-logos/`, excluido de Git, durante 7 días. Agrupa solicitudes simultáneas por ID y permite hasta 4 descargas upstream a la vez. La cola tiene un máximo de 64 IDs. Los logos tienen un límite independiente de 120 peticiones/minuto por IP y usuario; no consumen la cuota diaria de consultas del catálogo ni su límite de 30 peticiones/minuto. Un fallo conserva la imagen anterior; un logo ausente establece una espera persistente de una hora.

SQLite **versión 8** añade `servicios_gestopago_logos` (`idServicio`, `png`, `actualizado_en`) sin borrar usuarios, carrito, pedidos ni catálogo. La app guarda cada PNG una sola vez por proveedor. Los logos guardados aparecen también sin sesión remota o sin conexión; tras 7 días se renuevan en segundo plano cuando hay acceso. La caché de PNG ocupa como máximo 64 MiB en cada lado y la memoria de la app está acotada a 64 imágenes/8 MiB. Las respuestas se limitan a 1 MiB por PNG y a dimensiones de 4096 px/4 megapíxeles. PNG inválido, error de descarga o error de decodificación muestran un icono de respaldo sin impedir consultar Servicios.

Después de actualizar el código, reinicia el backend y vuelve a ejecutar Flutter con `--dart-define-from-file=app_config.local.json`. No hace falta introducir accesos personales ni configurar credenciales nuevas para las imágenes.

## Reglas verificadas en la documentación

Fuente: [PuntoRed API Technical Specification](https://documenter.getpostman.com/view/19876210/Uz5MFtdn), colección pública consultada durante la implementación.

- La descripción de `Authorization` especifica **POST form-urlencoded** con `idDistribuidor`, `codigoDispositivo` y `password`. Así se implementó. El ejemplo de URL de la misma colección contiene esos valores en query; esta discrepancia debe confirmarse con la cuenta real. No se implementó un fallback que coloque contraseñas en URLs ni se usaron credenciales públicas de demostración.
- `X-API-Key` se requiere cuando fue proporcionada al integrador.
- El token tiene vigencia documentada de 24 horas y se guarda como `GESTOPAGO_TOKEN` con metadatos de perfil, obtención, expiración y rechazo en `.env`. La renovación es bajo demanda. Para **catálogo**, un rechazo por expiración invalida el token pero no repite autenticación ni `getProductList` en ese intento. Logos y saldo conservan su comportamiento anterior. Una respuesta de negocio `05` no dispara nuevas autenticaciones.
- `getProductList` se actualiza exclusivamente mediante un proceso separado, deshabilitado por defecto: **como máximo un intento automático por día local y nunca antes de 24 horas desde el intento anterior**. Una reserva SQLite `BEGIN IMMEDIATE` compartida entre procesos consume la cuota antes de autenticar. No se utilizan automáticamente las otras dos consultas del límite del proveedor. Fallos, expiración, desconexiones y reinicios no liberan la reserva ni provocan reintentos. Flutter, cotizaciones y compras DEMO solo leen datos guardados, incluso cuando están vencidos; las compras DEMO conservan su bloqueo de vigencia. Configuración, migración y verificación: [CATALOGO.md](CATALOGO.md).
- Se usa el sobre `RESPONSE / MENSAJE / CODIGO=01 / PRODUCTOS / producto`. El parser procesa todos los nodos del catálogo; `legend` conserva CDATA e instrucciones. La muestra basada en el catálogo público está en `test/fixtures/gestopago-catalog.xml`: conserva todos sus atributos y abrevia las instrucciones para las pruebas. No se usa como catálogo de producción.
- `precio` con `tipoFront=1` es precio final; con `tipoFront=2` es la comisión de la operación. La interfaz distingue **Precio**, **Comisión reportada** e **Importe reportado** para tipos no especificados, sin deducir costo mayorista o importe de recibo.
- Las categorías se obtienen de `idCatTipoServicio`, con los nombres documentados. Los IDs desconocidos aparecen como `Categoría N`.

El parser rechaza DTD y declaraciones de entidades (incluidas externas), XML mal formado, sobres inesperados, exceso de profundidad y documentos de más de 4 MiB. Solo se procesan entidades XML estándar dentro de un documento sin DTD. Los registros se validan y normalizan; los IDs duplicados idénticos se deduplican, mientras los conflictivos o inválidos impiden marcar la sincronización como completa. No se transmite ningún token del proveedor a Flutter.

El guardado del token reemplaza el `.env` de forma atómica y conserva las demás
credenciales, comentarios y valores multilínea. El archivo sigue excluido de Git.
Las escrituras y autenticaciones concurrentes se serializan dentro de la instancia
del backend; se mantiene el requisito de ejecutar una sola instancia. El `.env`
debe ser escribible por el proceso. Si no puede guardarse, se devuelve un error
sanitizado, sin imprimir el token. No hace falta editar manualmente estos valores.
El perfil DEMO usa variables `GESTOPAGO_DEMO_TOKEN*` independientes y no hereda
el token del catálogo. La persistencia del token no convierte una respuesta `05`
sin productos en un catálogo válido.

## SQLite y sincronización

La versión real era **6**, ahora es **7**. La migración crea `servicios_gestopago` y `servicios_gestopago_sync`, con índices por categoría y proveedor. Se conservan las tablas existentes y no se requiere reinstalar.

`servicios_gestopago` contiene los once campos del producto, `actualizado_en` y `activo`. Los booleanos opcionales se guardan como 0/1/null. El catálogo se inserta y actualiza dentro de una transacción; los IDs mantienen su clave primaria. Una actualización completa, no vacía y validada desactiva ausentes y reactiva recibidos. Catálogos vacíos, parciales, errores y respuestas stale no desactivan los productos anteriores. Las respuestas más antiguas que el catálogo local se ignoran.

Al entrar se consulta SQLite y se muestra inmediatamente el catálogo local. Se sincroniza si vence su fecha `sync_after`, siempre que exista acceso autorizado en esa sesión. La interfaz conserva datos ante falta de red y muestra mensajes de actualización, vacío, fallo, datos guardados o configuración faltante. Consultas SQL con parámetros, buscador con debounce y paginación de 50 productos evitan cargar todo el catálogo a la vez. El catálogo no se mezcla con `producto`, carrito, stock ni pedidos de la tienda.

## Archivos y dependencias

Nuevos:

- `lib/models/servicio_gestopago_model.dart`: modelo, categorías y significado de importes.
- `lib/services/gestopago_service.dart`: HTTP y acceso personal en memoria.
- `lib/services/gestopago_repository.dart`: esquema, consultas y sincronización SQLite.
- `lib/screens/servicios_page.dart` y `detalle_servicio_page.dart`: catálogo y detalle.
- `lib/models/servicio_logo_model.dart`, `lib/services/gestopago_logo_service.dart` y `lib/widgets/servicio_logo.dart`: validación, caché y presentación de PNG.
- `backend/src/routes/services.js`: endpoints privados y límite de solicitudes.
- `backend/src/routes/login.js`, `backend/src/services/login_session.js` y `login_mail.js`: verificación de correo y sesiones automáticas.
- `backend/src/services/gestopago_token_store.js`: persistencia privada del token diario en `.env`, actualización atómica y separación por perfil.
- `backend/gestopago_token.test.js`: 12 pruebas de persistencia, reinicios, vencimiento, concurrencia y conservación de configuración.
- `backend/src/services/gestopago_client.js`, `gestopago_xml.js`, `gestopago_catalog.js`, `gestopago_error.js` y `services_access.js`.
- `backend/src/services/gestopago_png.js` y `gestopago_logos.js`: validación y caché de logos.
- `backend/scripts/services_access.js`: emisión/revocación local de accesos.
- `backend/gestopago.test.js`, `backend/login.test.js`, `backend/test/fixtures/gestopago-catalog.xml`, `test/gestopago_test.dart` y este documento.
- `backend/logos.test.js`, `backend/test/fixtures/service-logo.png` y `test/gestopago_logo_test.dart`: pruebas de logos. El PNG de prueba procede del icono Android del proyecto; nunca se usa como imagen de un proveedor en la app.
- `test/servicios_categorias_test.dart`: mosaicos, representantes activos, búsqueda, navegación, imágenes offline, pantallas de 320 px y texto ampliado.

Modificados: `lib/screens/usuario_page.dart`, `login_page.dart`, `verificar_codigo_page.dart`, `lib/sqlhelper.dart`, `backend/server.js`, `backend/package.json`, `backend/package-lock.json`, `backend/.env.example`, `pubspec.yaml`, `pubspec.lock`, `README.md` y `test/widget_test.dart` (se reemplazó el contador de ejemplo obsoleto por una prueba del login real). Dependencias agregadas: **fast-xml-parser ^5.11.2** y **nodemailer ^10.1.0** en Node y **sqflite_common_ffi ^2.4.3** solo para pruebas SQLite en Flutter.

## Pruebas y pendientes

```powershell
cd .\backend
npm test
cd ..
flutter analyze
flutter test --dart-define-from-file=app_config.local.json
flutter build apk --debug --dart-define-from-file=app_config.local.json
```

Las pruebas usan la muestra pública, respuestas simuladas y bases SQLite temporales. Cubren XML, atributos/CDATA, opcionales, deduplicación, rechazo de documentos peligrosos, autorización, expiración, caché, cuota persistente, fallos, migraciones reales 6→8 y 7→8, transacciones, filtros, consulta offline, orden del menú y navegación al detalle, además de PayPal.

Resultados después de integrar mosaicos, logos y corregir SMTP: **41 pruebas Node pasaron** (13 catálogo, 7 autenticación/correo, 9 logos y 12 PayPal); **42 pruebas Flutter pasaron** (17 Servicios/autenticación, 6 logos, 5 mosaicos, 13 PayPal y 1 de arranque). Incluyen envío simulado de correo, código de un solo uso, intentos/vencimiento, revocación, vinculación con el usuario SQLite, migraciones 6→8 y 7→8, carga automática sin diálogo, reutilización del PNG y navegación por mosaicos de tres columnas. Los archivos modificados pasan el análisis sin avisos. No se enviaron correos reales durante estas pruebas.

Verificación con el catálogo local real: se descargó correctamente un PNG de **5213 bytes** del `idServicio=2284` mediante el cliente autenticado, se guardó en la caché ignorada del backend y se inspeccionó visualmente. No se volvió a consultar `getProductList` ni se realizaron transacciones.

Para probar con tu comercio, configura las credenciales reales en `.env`, reinicia el backend y vuelve a iniciar sesión en la app. No hace falta emitir ni introducir un acceso personal. La prueba real del logo validó la autenticación form-urlencoded para esta cuenta y el acceso a imágenes; compara también el catálogo completo de tu distribuidor con el resultado normalizado. No se realizaron transacciones reales.

El backend admite una instancia de Node, igual que la integración PayPal existente. Para múltiples instancias deben centralizarse caché, cuota y accesos en una base del servidor. La habilitación de pagos/recargas, cifrado transaccional y conciliación corresponden a una fase posterior.
