# Historial de entregas Gestopago y pagos confirmados

Se reutilizan `digital_orders`, `digital_payments`, `gestopago_attempts`,
`gestopago_events` y los trabajos existentes. No hay una segunda compra ni una
segunda base de datos. Este cambio no requiere migraciones: el esquema digital
v2 ya contiene todos los datos necesarios. No se modifica la base instalada.

## Archivos de esta entrega

- Backend: `server.js`, `src/services/digital_incidents.js` (nuevo),
  `src/services/digital_orders.js`, `src/repositories/digital_orders.js`,
  `src/routes/digital_orders.js`, `src/workers/digital_fulfillment.js`.
- Flutter: `lib/models/pedido_digital_model.dart`,
  `lib/services/pedidos_digitales_service.dart`, `lib/services/gestopago_service.dart`,
  `lib/screens/pedidos_digitales_page.dart`, `lib/screens/resultado_servicio_page.dart`,
  `lib/screens/admin_page.dart`.
- Pruebas: `backend/demo.test.js`, `backend/digital.test.js`,
  `test/pedidos_digitales_test.dart`.
- Configuración de ejemplo/documentación: `backend/.env.example` (solo variable
  nueva sin valor), `backend/GESTOPAGO_DEMO.md`, `backend/COMPRAS_DIGITALES.md` y
  este archivo nuevo. No se editaron `.env`, credenciales, SQL ni la colección Postman.

## Criterios

Una incidencia es una compra con captura PayPal guardada y estado del pago
`COMPLETED`, cuya entrega todavía no tiene estado `SUCCEEDED`. Incluye entregas
pendientes, resultados inciertos, revisión manual y revisión de posible reembolso.
No significa que todos esos casos sean rechazos definitivos.

| Respuesta / situación | Compra | Interpretación |
| --- | --- | --- |
| sendTx HTTP 2xx + código exacto 01 + ID_TX/autorización válidos + importe correcto | SUCCEEDED | Entrega confirmada |
| Flujo local de la aplicación, sin envío al proveedor | MANUAL_REVIEW | Pago guardado; solicitud En revisión, sin XML ni identificadores inventados |
| 03, 04, 05 u otro código sin semántica definitiva verificada | MANUAL_REVIEW | Conservar respuesta; no inferir que no se aplicó |
| XML inválido/incompleto, código 01 sin identificadores, importe incongruente, timeout o desconexión | UNKNOWN | Resultado incierto, conciliación pendiente |
| Código 02 o confirmTx 70 según contrato existente | REFUND_REVIEW | Proveedor informa no aplicada; revisión humana, sin reembolso automático |
| Error HTTP 4xx, perfil inválido o conciliación agotada/vencida | MANUAL_REVIEW | Revisar el diagnóstico; no dar por entregada ni reenviar |

HTTP 200 por sí solo nunca completa la compra. El código 06 de sendTx no acredita
la entrega. La regla final solicitada exige código 01 también en DEMO cuando se
concilia: confirmTx 06 conserva identificadores y evidencia y pasa a revisión manual
con diagnóstico `GESTOPAGO_CONFIRMATION_REQUIRES_REVIEW`. Esto no redefine el
significado del 06 del proveedor, sino que exige revisión humana bajo esta política
de aceptación. Las simulaciones históricas mantienen su comportamiento anterior.
Los identificadores vacíos, negativos o formados únicamente por ceros no se
muestran como identificadores de transacción o autorización válidos.

La verificación/captura PayPal Sandbox no cambia. La captura se verifica contra
orden, UUID, moneda e importe y se guarda junto con el trabajo en una transacción
SQLite antes de permitir sendTx. UPC único, una tentativa por compra, captura
única y arrendamientos de trabajos mantienen la idempotencia. La evidencia
DEMO y el sobre original siguen cifrados. No se repite sendTx para conciliar.

Se conservan las consultas confirmTx existentes para resultados UNKNOWN:
misma operación original, al menos 62 segundos después del envío, antes de 24
horas y como máximo cinco consultas con pausas. No se ejecutaron aquí. Los códigos
03/04/05 pasan a revisión manual y no inician nuevas consultas automáticas.

## Pantallas y API

- Usuario: **Compras digitales → En revisión**. Los otros filtros son
  Todas y Completadas. El filtro se aplica en SQL antes de paginar, no solo en los
  elementos descargados. Abrir un pedido o actualizar el historial solo hace GET.
- Detalle: fecha local del dispositivo, servicio, total, estado PayPal, estado de
  entrega, código/mensaje y UUID, orden/captura PayPal, UPC e identificadores
  disponibles. Los estados inciertos no ofrecen otro pago ni cancelación.
- Administrador: **Panel de administración → Incidencias de compras digitales**.
  Es una consulta de solo lectura con filtros y detalle del historial de respuestas.
  No modifica estados, no reembolsa, no captura ni envía operaciones.
- `GET /digital-orders?filter=all|completed|incidents[&cursor=...]`: solo propias.
- `GET /digital-orders/:id/events`: eventos propios, últimos 100, más recientes primero.
- `GET /digital-orders/review?filter=incidents[&cursor=...]`: revisión de todos los
  propietarios, únicamente para revisores autorizados.
- `GET /digital-orders/review/:id`: comprobante e historial de eventos seguros.

Las respuestas administrativas omiten los datos de aplicación del cliente
(teléfono/referencia). Ninguna ruta devuelve PIN, saldo, signed, llaves, tokens,
sobres cifrados ni XML. Se muestran campos permitidos, nunca el objeto de evidencia.
Los mensajes que parecen contener secretos/XML se reservan para conciliación
segura; el original se conserva cifrado. Los códigos y diagnósticos no se inventan.

## Autorizar un administrador (no realizado automáticamente)

El rol de administrador en SQLite Flutter no prueba autoridad en el servidor.
La sesión existente debe haber verificado el correo mediante OTP del backend.
El servidor compara su identidad con `DIGITAL_REVIEW_SUBJECTS`, una lista de
hashes SHA-256 del correo en minúsculas, separados por comas. Vacía deniega acceso.
No se introducen nuevas contraseñas ni códigos en la app.

Para obtener un hash local, sustituir el correo de ejemplo en PowerShell:

```powershell
$reviewEmail = 'administrador@example.com'.Trim().ToLowerInvariant()
$reviewHasher = [System.Security.Cryptography.SHA256]::Create()
([BitConverter]::ToString($reviewHasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($reviewEmail)))).Replace('-', '').ToLowerInvariant()
$reviewHasher.Dispose()
```

Después de revisar quién debe tener acceso, colocar ese hash en la variable
`DIGITAL_REVIEW_SUBJECTS` de `backend/.env`. No es una clave de Gestopago. Requiere
reiniciar el backend para leer la lista. Mantener `GESTOPAGO_TX_MODE=simulated`
o `disabled`; no cambiarlo a demo para consultar el historial. Si aparece acceso
denegado, comprobar el correo verificado y que el login utilizó el OTP del backend.

## Verificación segura sin proveedores

Resultados de esta entrega: **147 pruebas Node y 57 pruebas Flutter aprobadas**.
`flutter analyze --no-pub` conserva siete avisos informativos anteriores en
`mail_helper.dart`, `main.dart`, `editar_usuario_page.dart` y `productos_admin_page.dart`;
no añadió avisos en los archivos de esta entrega. El modo local se comprobó como
`simulated`, sin cambiar configuración, credenciales ni datos instalados.

Desde `backend`:

```powershell
npm test
```

Las pruebas inyectan transportes falsos y bloquean redes de proveedores. Las
respuestas XML 01/03/04/05, incompletas y el timeout están etiquetadas como
sintéticas en los tests, no como comprobantes recibidos. Se prueban las asociaciones
PayPal/UUID/UPC, reapertura SQLite temporal, evidencia cifrada, filtros, permisos y
ausencia de identificadores inventados. No se insertan pedidos de prueba en la
base de datos de la aplicación.

Desde la raíz del proyecto:

```powershell
flutter test test/pedidos_digitales_test.dart --plain-name "incidencia sintética"
flutter test test/pedidos_digitales_test.dart --plain-name "revisión administrativa sintética"
```

Esas pruebas construyen las pantallas Flutter con una API sintética: pulsar el filtro,
abrir el detalle y comprobar captura/código/mensaje sin ID_TX ni autorización ausentes.
No necesitan configurar DEMO ni pagar.

Para revisar una incidencia **ya existente** en la app instalada:

1. Mantener DEMO desactivado y acceder con la cuenta propietaria mediante OTP.
2. Abrir Compras digitales y pulsar En revisión.
3. Abrir el pedido y comparar UUID, captura PayPal y UPC con el mismo pedido del
   backend; comprobar código y mensaje, sin interpretar HTTP 200 como éxito.
4. Volver a abrir o actualizar; el pedido debe conservar la misma captura y UPC.
5. Con la cuenta revisora autorizada, abrir el panel administrativo y revisar los
   eventos del mismo UUID. Actualizar no ejecuta conciliaciones ni pagos.

Si no hay incidencias guardadas, el filtro estará vacío. No se fabrican incidencias
en la base instalada para la demostración. Las respuestas obtenidas directamente
en Postman no se asocian automáticamente a una compra Flutter. Una futura prueba
DEMO completa necesita autorización independiente, catálogo vigente, perfil válido
y evaluación de saldo/costos y conciliación; no forma parte de esta verificación.
