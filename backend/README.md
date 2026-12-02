# PayPal Sandbox para mi_app

El módulo independiente de órdenes digitales y su simulación están en
[COMPRAS_DIGITALES.md](COMPRAS_DIGITALES.md). El adaptador remoto restringido al caso
autorizado se configura en [GESTOPAGO_DEMO.md](GESTOPAGO_DEMO.md): revisar el perfil
separado y la migración antes de habilitar `demo`.

Backend pequeño para Flutter móvil: Node.js 22.13 o posterior, Express, dotenv y `fetch` nativo. La moneda inicial está centralizada en `paypal.js` (`MXN`) y en `PaypalService.currency` en Flutter. No se usan SDKs PayPal de terceros ni CORS para el cliente móvil.

## Configurar credenciales e iniciar

En PowerShell, desde la raíz del proyecto:

```powershell
cd backend
Copy-Item .env.example .env
# Edita .env antes de iniciar.
npm install
npm start
```

En **backend/.env**, coloca exclusivamente tus credenciales de la aplicación **Sandbox**:

```dotenv
PAYPAL_CLIENT_ID=TU_CLIENT_ID_SANDBOX
PAYPAL_CLIENT_SECRET=TU_CLIENT_SECRET_SANDBOX
PAYPAL_BASE_URL=https://api-m.sandbox.paypal.com
PORT=3000
PUBLIC_BASE_URL=http://10.0.2.2:3000
```

`PUBLIC_BASE_URL` debe ser accesible desde el navegador del dispositivo. Se utiliza para las páginas informativas de regreso/cancelación. Es preferible una URL HTTPS accesible; el ejemplo HTTP es para desarrollo local en Android Emulator. La autorización ocurre siempre en HTTPS en el dominio PayPal Sandbox. Si PayPal rechaza tu URL de retorno local, usa una URL HTTPS que dirija a este backend y actualiza `PUBLIC_BASE_URL`.

`.env`, `node_modules/` y `data/` están ignorados en Git. `.env` no se agrega a `pubspec.yaml`, assets ni al APK. El backend lee `.env` junto a `server.js`, independientemente del directorio desde el que lo ejecutes. No pongas credenciales PayPal en Flutter, SQLite ni variables `--dart-define`.

En Windows, `npm start` ejecuta `start.js`, que agrega a Node los certificados raíz ya confiables de Windows antes de iniciar el servidor. Esto permite redes con certificados corporativos sin desactivar HTTPS. El archivo público `data/windows-ca.pem` se regenera al iniciar y está ignorado por Git. Si ya configuraste `NODE_EXTRA_CA_CERTS`, se conserva esa configuración. En otros sistemas se utiliza la confianza predeterminada de Node. Inicia mediante `npm start`; `node server.js` omite este ajuste.

Comprobar arranque:

```powershell
Invoke-RestMethod http://localhost:3000/health
# status: ok; environment: sandbox
npm test
```

`/health` comprueba el servidor; no verifica las credenciales. Sin credenciales, las operaciones PayPal responden `503 PAYPAL_NOT_CONFIGURED`.

## URL para Flutter

Desde la raíz del proyecto:

```powershell
flutter pub get
flutter run --dart-define-from-file=app_config.local.json
```

| Entorno | PAYPAL_BACKEND_URL y PUBLIC_BASE_URL |
| --- | --- |
| Android Emulator estándar | `http://10.0.2.2:3000` |
| Android físico, misma red Wi-Fi | `http://IP_LOCAL_DE_TU_PC:3000` |
| Backend remoto | `https://tu-backend.example` |

Configura primero `app_config.local.json` siguiendo el [README principal](../README.md). Para un dispositivo físico, configura `PUBLIC_BASE_URL` en `.env` y `PAYPAL_BACKEND_URL` en `app_config.local.json` con la misma dirección accesible. Permite el puerto 3000 en el firewall local si hace falta. `localhost` dentro del emulador/dispositivo no es tu PC.

El manifest **debug** permite HTTP local únicamente durante desarrollo. El manifest principal se conserva. Para un APK release utiliza HTTPS y pasa la URL al compilar:

```powershell
flutter build apk --dart-define-from-file=app_config.local.json --dart-define=PAYPAL_BACKEND_URL=https://tu-backend.example
```

No se necesitan intent filters ni deep links: el comprador abre PayPal en su navegador, regresa manualmente a la app y pulsa **Verificar y finalizar**. `url_launcher`, publicado por Flutter, soporta Android y abre la URL HTTPS en el navegador externo. Ver [documentación del paquete](https://pub.dev/packages/url_launcher).

## PayPal Developer Dashboard y prueba real Sandbox

1. Entra al [Developer Dashboard](https://developer.paypal.com/dashboard/).
2. En **Apps & Credentials**, selecciona **Sandbox**, crea/selecciona una aplicación REST asociada al vendedor Business Sandbox y copia su Client ID y Client Secret a `backend/.env`.
3. En **Sandbox → Accounts**, utiliza una cuenta **Business** como vendedor y una **Personal** distinta como comprador. Consulta email/contraseña de la cuenta Personal y asegúrate de que tenga fondos de prueba y que tu vendedor pueda recibir MXN. [Cuentas Sandbox](https://developer.paypal.com/sandbox-testing/accounts).
4. Inicia el backend, configura la URL de Flutter y ejecuta la app en Android. Habilita ubicación y la huella/PIN requeridos por el checkout existente.
5. Añade productos con stock, abre **Pagar y finalizar**, comprueba **Ubicación obtenida automáticamente**, selecciona **PayPal** y pulsa pagar.
6. Pulsa **Abrir PayPal**, inicia sesión con el comprador Sandbox y autoriza. Regresa a Flutter y pulsa **Verificar y finalizar**.
7. Solo una captura confirmada como `COMPLETED`, con IDs, monto y moneda correctos, permite guardar el pedido, su ubicación y detalle, descontar stock y limpiar el carrito. Revisa el pedido y la transacción en Sandbox.
8. Prueba también cancelar desde PayPal y después **Cancelar pago** en Flutter. No debe generarse pedido ni cambiar stock/carrito.

Crear una orden o recibir un redirect no demuestra que se pagó. La consulta y captura se realizan desde el servidor usando [Orders v2](https://developer.paypal.com/api/orders/v2). El POST de captura puede devolver una representación mínima; se consulta la orden otra vez para validar el resultado completo.

## Endpoints y errores

| Endpoint | Comportamiento |
| --- | --- |
| `POST /paypal/create-order` | Recibe `checkoutId`, `amount` con dos decimales, `currency`; devuelve `orderId`, `status`, `approvalUrl`. |
| `POST /paypal/capture-order` | Recibe `checkoutId`, `orderId`; solo devuelve éxito validado con `status: COMPLETED`, `captureId`, `amount`, `currency`. |
| `POST /paypal/cancel-order` | Abandona una operación que no tiene captura iniciada/confirmada. Devuelve `CANCELLED`. |
| `GET /paypal/return`, `/paypal/cancel` | Páginas informativas; no crean pedidos ni capturan. |
| `GET /health` | Comprueba el arranque y entorno. |

Flutter genera un `checkoutId` aleatorio y un token aleatorio por operación, los guarda antes del primer request y envía el token en `X-Checkout-Token`. Este token identifica esa operación; no es un token OAuth de PayPal ni una credencial del vendedor. No sustituye un sistema de autenticación de usuarios del backend.

Errores JSON sin stack traces: `400` datos inválidos, `401` operación/token no válidos, `404` orden no encontrada, `409` no aprobada/conflicto/cancelada/revisión, `413` petición demasiado grande, `500` error interno, `502` fallo de PayPal/red/credenciales/respuesta inválida, `503` credenciales no configuradas. Flutter muestra mensajes amigables.

## Reintentos y cancelación

Se persisten las órdenes en `backend/data/orders.json` mediante reemplazo de archivo. Conserva este directorio entre reinicios y ejecuciones; no levantes varias instancias Node que escriban el mismo archivo. Flutter conserva la operación pendiente por usuario con `shared_preferences`. SQLite tiene identificadores PayPal únicos y comprueba duplicados dentro de la transacción.

Los reintentos reutilizan los identificadores de creación/captura en `PayPal-Request-Id`. Si el pago ya terminó, se devuelve la captura confirmada sin cobrar otra vez. Consulta [idempotencia de PayPal](https://developer.paypal.com/api/rest/reference/idempotency/). Una operación incierta antigua exige revisión antes de volver a hacer un POST; no se supone que PayPal conserva indefinidamente la clave de idempotencia.

**Continuar después** conserva la operación para retomar/verificar. Cancelar es posible antes de que se inicie la captura, incluso si el comprador ya autorizó. Si una captura se inició y su respuesta fue incierta, se bloquea la cancelación local hasta verificar: un timeout no demuestra que PayPal no cobró. No generes otra orden para resolverlo.

Si modificas el carrito mientras hay una operación pendiente, puedes cancelar esa operación desde la pantalla de pago si no se capturó. Si ya fue capturada, restaura los productos/precios/cantidades originales y el stock para completar el registro, o contacta al administrador con el ID de orden para conciliar o reembolsar manualmente. Se mantiene el carrito y la operación; no se vuelve a cobrar. El stock vuelve a comprobarse antes de capturar y dentro de la transacción.

## Alcance de esta integración

El catálogo, precios, usuarios, pedidos y stock actuales están únicamente en SQLite del dispositivo. El servidor valida formato, moneda, monto esperado de la operación y respuesta auténtica de PayPal, pero **no puede comprobar el precio contra un catálogo central ni autenticar las cuentas SQLite**. Un cliente modificado podría solicitar otro importe. Para un despliegue público con dinero real hacen falta catálogo/precios, autenticación y pedidos/reservas de stock del servidor, y conciliación de capturas/webhooks. No se rehízo esa arquitectura porque la integración solicitada conserva el proyecto local y comienza en Sandbox.

Una captura remota y la transacción SQLite no pueden ser atómicas entre sí. Si PayPal cobra y SQLite falla, la operación queda pendiente para recuperarla; no se revierte automáticamente el cobro y no se crea una segunda captura. Un reembolso, si es necesario, se realiza manualmente en Sandbox. Cambiar a producción requerirá además HTTPS, credenciales Live y completar esa validación de negocio; el valor predeterminado continúa siendo Sandbox.

## Archivos y migración

Flutter modificados: `lib/sqlhelper.dart`, `lib/screens/pagar_finalizar_page.dart`, `lib/screens/pedidos_page.dart`, `lib/screens/pedidos_admin_page.dart`, `pubspec.yaml`, `pubspec.lock`. Nuevo servicio: `lib/services/paypal_service.dart`. Nuevas pruebas: `test/paypal_service_test.dart`. Configuración Android: `android/app/src/debug/AndroidManifest.xml`. También se agregaron reglas a `.gitignore` y un enlace de documentación a `README.md`.

Flutter también regeneró los registros de plugins `ios/Runner/GeneratedPluginRegistrant.m`, `macos/Flutter/GeneratedPluginRegistrant.swift` y archivos de paquetes Swift en las carpetas `ephemeral`; la compilación actualizó `android/local.properties` a modo debug y archivos generados de Android/build. Son salidas del SDK, no cambios manuales a esas funcionalidades.

Backend nuevos: `package.json`, `package-lock.json`, `start.js`, `server.js`, `paypal.js`, `paypal.test.js`, `.env.example`, `.gitignore`, `README.md`. Dependencias directas nuevas: Flutter `http` y `url_launcher`; Node `express` y `dotenv`. No se actualizaron todas las dependencias.

SQLite pasa de **5 a 6**. Se reutiliza `metodo_pago` y se agregan únicamente `paypal_order_id TEXT`, `paypal_capture_id TEXT`, `estado_pago TEXT`. En `onUpgrade`, se revisan las columnas con `PRAGMA table_info`, se agregan las faltantes y se crean índices únicos para los dos IDs. Las bases nuevas tienen los mismos campos y restricciones únicas. No se borra la base ni se requiere reinstalar. Los pedidos históricos conservan su método de pago y campos nuevos nulos. Las nuevas compras solo admiten PayPal y se registran con `COMPLETED`.

`crearPedidoDesdeCarrito()` sigue usando una transacción y guarda detalle/stock/carrito. Exige un `PaypalPayment` verificado y la firma del carrito; no permite crear pedidos en efectivo ni recibir un estado `COMPLETED` arbitrario del caller. También compara la firma del carrito y el total en centavos con lo pagado. El administrador ve estado e IDs; el usuario ve **Pagado** sin IDs técnicos. El correo de confirmación incluye el ID de transacción (captura) y el ID de orden PayPal. Se conserva la autenticación biométrica y geolocalización. El mapa administrativo existente no se modifica.

## Verificación manual pendiente con tus credenciales

| Caso | Resultado esperado |
| --- | --- |
| Método de pago | Solo se muestra PayPal; no hay selector ni opción de efectivo. |
| PayPal Sandbox exitoso | Pedido con `COMPLETED`, ambos IDs, mismo monto; stock y carrito actualizados una sola vez. |
| PayPal cancelado antes de captura | Ningún pedido, stock/carrito intactos; se puede reintentar. |
| PayPal falla | Ningún pedido, stock/carrito intactos; operación incierta se conserva. |
| Ubicación no disponible | No se inicia PayPal ni se crea pedido. |
| Doble clic | Botón deshabilitado, indicador de progreso; una operación y un pedido. |
| Timeout después de captura | Reintento recupera la captura anterior sin otro cobro. |
| Actualizar instalación v5 | Pedidos y usuarios anteriores conservados; tres columnas nuevas. |

Pruebas automatizadas:

```powershell
cd backend
npm test
cd ..
flutter test test/paypal_service_test.dart
flutter analyze
```

Las pruebas usan respuestas simuladas; no reemplazan el pago real Sandbox con tus credenciales.

Verificado durante la implementación: `flutter pub get`, 13 pruebas Flutter, 12 pruebas Node, arranque real del backend y `/health`, y esquema/migración con un motor SQLite real (pedido anterior conservado y duplicados rechazados). Los seis archivos Dart de la integración pasan el analizador sin avisos. El análisis general muestra siete avisos informativos previos en correo, main, edición de usuarios y administración de productos.

La compilación Android debug también completó correctamente: `build/app/outputs/flutter-apk/app-debug.apk`. Hubo errores transitorios de certificados/red al descargar dependencias; la ejecución final utilizó un almacén temporal con certificados públicos de Java y Windows, sin desactivar TLS ni la validación de nombres y sin cambiar la configuración global de Java. No se instaló el APK ni se modificaron los datos del emulador. Sigue pendiente el pago real Sandbox con tus credenciales.
La actualización remota del catálogo está separada del servidor web y deshabilitada
por defecto. `GET /services/catalog` y las compras solo leen SQLite. Para revisar la
importación sin red, ejecuta `npm run catalog:status`. Ver [CATALOGO.md](CATALOGO.md)
antes de habilitar el actualizador diario.

Para diagnosticar la configuración DEMO sin red, secretos en pantalla ni cambios de
datos: `npm run gestopago:check`. Instrucciones con clics y comandos:
[GESTOPAGO_PASOS.md](GESTOPAGO_PASOS.md).
