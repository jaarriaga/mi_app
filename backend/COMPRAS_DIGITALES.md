# Compras digitales: implementación controlada

El modo remoto restringido `demo`, sus credenciales separadas y la migración v2
se describen en [GESTOPAGO_DEMO.md](GESTOPAGO_DEMO.md). Esta guía conserva también
la configuración del modo local `simulated`.

## Practicar con todos los productos del catálogo guardado

Para habilitar formularios sin consultar al proveedor:

```dotenv
DIGITAL_ORDERS_ENABLED=true
GESTOPAGO_TX_MODE=simulated
DIGITAL_SIMULATION_CATALOG_FORMS=true
```

Estos tres ajustes se aplicaron al archivo local `.env` para la práctica actual.
Requieren detener la instancia anterior con Ctrl+C y volver a ejecutar `npm start`.
No se modificaron credenciales, llaves, catálogo, fechas de actualización ni SQLite.

El catálogo completo guardado se puede usar aunque tenga más de 24 horas. No se
cambia su fecha para fingir vigencia. Se comprobaron localmente los 901 productos
guardados y sus opciones, sin crear compras ni contactar a los proveedores.

Las políticas explícitas existentes por producto tienen prioridad. Para los demás,
el indicador anterior habilita reglas **solo de práctica**:

- Recarga de precio fijo (tipoFront 1, categoría 2): teléfono de diez dígitos y
  confirmación, precio guardado.
- Otros productos de precio fijo tipoFront 1: referencia de práctica y confirmación,
  precio guardado.
- TipoFront 2: referencia, confirmación e importe del recibo; se suma la comisión
  guardada en el catálogo.
- Tipos sin contrato de formulario verificado o precio fijo cero: referencia e importe
  de práctica entre $1.00 y $10,000.00 MXN. No se interpreta el importe del catálogo
  como una tarifa contractual para esos tipos.

Los formularios genéricos admiten referencias alfanuméricas de práctica (1–100
caracteres); no validan un recibo real, dígito verificador ni requisitos específicos
del proveedor. La app lo identifica expresamente y permite usar datos ficticios.
No introducir PIN ni contraseñas. La cotización se calcula en el backend.

Estas reglas no se utilizan en DEMO ni producción; no amplían el caso remoto
582/133 ni sus controles de catálogo vigente, teléfono fijo y cifrado. Las compras
DEMO anteriores siguen siendo DEMO y sus trabajos quedan pausados en simulated.

Pasos en Flutter tras reiniciar backend y app:

1. Iniciar sesión y abrir Servicios, seleccionar categoría, producto y
   Consultar compra digital.
2. Completar los datos ficticios y su confirmación; indicar importe solo cuando
   el formulario lo pida. Pulsar Revisar cotización.
3. Revisar importe y comisión antes de abrir PayPal Sandbox. El pago conserva
   la integración Sandbox existente: el backend no inventa una captura PayPal.
4. Si decides autorizar el pago de prueba, regresar y pulsar Verificar pago y
   continuar. El servicio se procesa localmente, sin sendTx/confirmTx.
5. Consultar Compras digitales: el pago confirmado queda **En revisión**, sin ID_TX,
   autorización ni respuesta XML inventados. El servidor conserva internamente el
   modo local y su evidencia de revisión, sin presentar un servicio como entregado.

La simulación no crea errores o incidencias del proveedor al azar. Las respuestas
03/04/05 y timeouts siguen cubiertas por pruebas sintéticas independientes.

Verificación de esta ampliación: 149 pruebas del backend y 59 de Flutter aprobadas.
Las pruebas de formulario llegan a la cotización y muestran PayPal Sandbox usando
clientes falsos; no se realizaron pagos ni solicitudes a Gestopago durante el cambio.

## Estado y límites de esta entrega

Se implementaron órdenes digitales persistentes, cotización en servidor, PayPal Sandbox,
procesamiento asíncrono, modos simulado/DEMO y pantallas Flutter. El checkout,
carrito, stock y tablas de pedidos físicos conservan su implementación.

**No se realizaron compras ni operaciones con proveedores durante el desarrollo.** Los
tests usan clientes falsos en memoria y servidores HTTP locales. No se enviaron correos.

Las compras digitales están desactivadas por defecto. Al habilitar las pruebas manuales,
PayPal usa exclusivamente Sandbox. En modo `simulated`, la aplicación utiliza
`pendingReviewSupplier`: después de guardar el pago, deja la compra en MANUAL_REVIEW
y registra `DIGITAL_DELIVERY_REVIEW_PENDING`, sin HTTP, XML, código comercial ni IDs
de proveedor. La interfaz muestra En revisión y conserva la identificación PayPal
Sandbox al pagar. Los formularios y detalles ya no muestran los avisos repetidos de
simulación; el modo interno y las restricciones DEMO se conservan.
El helper `simulatedSupplier` sigue disponible para fixtures de tests y puede generar
identificadores sintéticos; no es el adaptador local que monta `server.js`.

`getBalance()` está implementado como consulta privada del cliente de backend, con
Bearer y API key opcional; interpreta código `10` y saldo numérico. No se publica el
saldo del distribuidor en Flutter ni se consulta durante una simulación.

El helper AES implementa el algoritmo aportado: JSON UTF-8 → AES-256-CBC con KEY Base64
de 32 bytes e IV Base64 de 16 bytes → Base64. El padding automático PKCS#7 de AES es
compatible con `AES/CBC/PKCS5Padding` de Java. No deriva claves del Bearer ni inventa IV.
Falta contrastarlo con un vector oficial de **tu cuenta**.

El cliente general mantiene bloqueados `sendTx()`/`confirmTx()`. El adaptador
`gestopago_demo_supplier.js` reutiliza su autenticación y sobre HTTP con un perfil
DEMO separado, PayPal Sandbox y el único caso permitido. No hay modo `live`.

## Archivos de esta entrega

Modificados:

- `backend/server.js`: rutas digitales independientes, inicio diferido de SQLite y ciclo del trabajador.
- `backend/src/services/gestopago_client.js`: getBalance, preparación HTTP y bloqueo de transacciones reales.
- `backend/src/services/login_session.js`: permiso `digital:purchase` para sesiones nuevas de correo verificado.
- `backend/login.test.js`: valida permiso digital sin conceder administración; sesión antigua requiere nuevo login.
- `backend/.env.example`: variables seguras sin valores reales.
- `backend/package.json`: comando de pruebas con bloqueo de fetch hacia proveedores externos.
- `backend/README.md`, `README.md`: enlaces a esta guía.
- `lib/services/gestopago_service.dart`: reutiliza la sesión del servidor para la API digital,
  admite 201/202 y descarta respuestas de una sesión cerrada.
- `lib/screens/detalle_servicio_page.dart`: acceso al formulario de compra.
- `lib/screens/usuario_page.dart`: acceso al historial separado.
- `test/gestopago_test.dart`: actualiza el texto esperado del detalle; sigue verificando consulta offline sin compras.

Nuevos:

- `backend/src/db/digital_database.js` y `migrations/001_digital.sql`.
- `backend/src/repositories/digital_orders.js`.
- `backend/src/routes/digital_orders.js`.
- `backend/src/services/digital_orders.js`, `digital_policy.js`.
- `backend/src/services/gestopago_crypto.js`, `gestopago_transaction_xml.js`.
- `backend/src/workers/digital_fulfillment.js`.
- `backend/digital.test.js`, `digital-policy.example.json`, esta guía.
- `backend/testing/block_provider_network.js`: bloqueo de red externa durante `npm test`.
- `lib/models/pedido_digital_model.dart`.
- `lib/services/pedidos_digitales_service.dart`.
- `lib/screens/compra_servicio_page.dart`, `resultado_servicio_page.dart`, `pedidos_digitales_page.dart`.
- `test/pedidos_digitales_test.dart`.

No se agregaron dependencias: se usa `node:sqlite`, disponible en Node 22.13 instalado
en este proyecto. Esa versión de Node emite un aviso de funcionalidad experimental.
No se cambió la base SQLite de Flutter ni se migraron sus datos.

## Persistencia y concurrencia

Base independiente: `backend/data/digital.sqlite`, excluida de Git, junto con WAL/SHM.
Una base nueva se inicializa hasta v2. Una base v1 exige revisión y aprobación
explícita de la migración 002, como indica la guía DEMO. No altera `orders.json` físico.

| Tabla | Contenido y restricciones |
| --- | --- |
| `digital_orders` | Propietario por hash del correo verificado, ID SQLite orientativo, producto/servicio y snapshot, datos de aplicación, importe/moneda, estado/fechas, idempotencia por propietario y solicitud, bloqueo temporal de pago. |
| `digital_payments` | Orden PayPal UNIQUE, captura UNIQUE, identificadores estables de creación/captura, intentos, fecha, estado y evidencia de una captura en conflicto. |
| `gestopago_attempts` | Un intento por orden, UPC UNIQUE, parámetros originales de simulación, resultado XML normalizado, código, ID_TX, autorización y fechas. |
| `digital_jobs` | Trabajo FULFILL o CONFIRM por orden, fecha programada, lease y contador; UNIQUE(orden,tipo). |

Los importes se guardan en **centavos INTEGER**. WAL, `synchronous=FULL`, claves
foráneas y `BEGIN IMMEDIATE` protegen cambios locales. La captura acreditada y el
trabajo pendiente se guardan en **la misma transacción SQL**. Los leases se comprueban
al guardar respuestas; un proceso con un lease vencido no puede sobrescribir el nuevo.

Esto no convierte PayPal y GestoPago en una transacción distribuida. Si el proceso
termina después de capturar y antes de acreditar SQL, se recupera verificando de nuevo
la **misma orden**. En esta entrega la conciliación automática es la del servicio;
la recuperación del pago pendiente se inicia desde la interfaz al pulsar Verificar.

Si un proceso muere durante un envío, el trabajo pasa a conciliación; **no se repite
sendTx**. No borrar la base ni generar otra orden para resolver una incertidumbre.

Para esta aplicación local se recomienda una instancia del backend. Los datos digitales
usan locks SQL entre procesos; el catálogo también usa SQLite compartido. Las sesiones y checkout físico todavía tienen
componentes JSON/en memoria y no forman una arquitectura preparada para múltiples nodos.

## Identidad y API

Solo se aceptan sesiones `sga_…` emitidas después de verificar el correo con OTP, con
permiso `digital:purchase`. Las sesiones antiguas solo de catálogo deben iniciar sesión
de nuevo. Los accesos manuales `sgp_…` no sirven para comprar. Cambiar de instalación o
de ID SQLite conserva el historial si se verifica el mismo correo; otro correo no puede
leer, cancelar ni pagar esa orden. La sesión Flutter es en memoria: después de cerrar
la aplicación se vuelve a iniciar sesión y se recuperan las órdenes desde el servidor.

Todas las rutas usan `Authorization: Bearer <sesión propia>`, nunca el JWT de GestoPago:

| Método/ruta | Función |
| --- | --- |
| GET `/digital-orders/products/:idProducto` | Disponibilidad y formulario permitido por la política. |
| POST `/digital-orders` | Cotiza/persiste; header UUID `Idempotency-Key`; body `{productId, application}`. No admite precio/propietario del cliente. |
| POST `/digital-orders/:id/paypal-order` | Crea o recupera una orden Sandbox por el importe persistido. |
| POST `/digital-orders/:id/confirm-payment` | Verifica/captura; devuelve 202 con el estado persistido, sin esperar al servicio. |
| GET `/digital-orders/:id` | Estado/comprobante propiedad del usuario. |
| GET `/digital-orders?cursor=…` | Historial paginado de 50, con `nextCursor`; maneja empates de fecha. |
| POST `/digital-orders/:id/cancel` | Cancela localmente antes de captura. No reembolsa fondos capturados. |

Hay límites de solicitudes por identidad. HTTPS es obligatorio en Flutter release.
No registrar headers, signed, claves, referencias completas ni respuestas crudas en consola.
Los redirects `/digital-paypal/return` y `/digital-paypal/cancel` son páginas públicas
informativas separadas de las compras físicas; no modifican el estado de una orden.

## Flujo de compra

1. El usuario abre un producto del catálogo. DEMO exige catálogo reciente y completo.
   `simulated` lee exclusivamente el snapshot guardado, que debe ser completo y tener
   una fecha válida, pero puede estar vencido. No consulta a Gestopago para cotizar
   o comprobar disponibilidad de una simulación. Ambos modos conservan la política
   explícita que coincide con producto, servicio, tipoFront y categoría.
2. Flutter solicita teléfono y confirmación, o referencia y monto del recibo, según la
   política. Las reglas y el total se vuelven a validar en el servidor.
3. Se guarda una cotización de 10 minutos. El usuario revisa importe y comisiones.
4. Se crea PayPal Sandbox con `custom_id=digital:<id>` e `invoice_id=<id>`; los IDs
   de idempotencia se guardan antes de llamadas externas.
5. El usuario autoriza en el navegador y vuelve a pulsar Verificar. El backend consulta
   PayPal, valida asociación, importe exacto y MXN, captura si está APPROVED y vuelve a
   consultar. Solo COMPLETED con una captura COMPLETED válida acredita el pago.
6. La transacción SQL registra la captura y encola el trabajo. La interfaz consulta el
   estado; salir de la pantalla no elimina la orden.
7. El trabajador selecciona el adaptador del modo persistido en la compra, guarda
   el resultado y publica un comprobante marcado como simulado o Gestopago DEMO.
8. Un resultado incierto pasa a UNKNOWN; se concilia con el mismo sobre original.
   Al volver a iniciar el backend con el módulo habilitado se recuperan trabajos pendientes.

La lógica de idempotencia de PayPal reutiliza UUID independientes por tipo de operación.
Tras 5 horas de un intento incierto se solicita revisión, sin suponer que el proveedor
conserve indefinidamente sus claves de idempotencia. Ver
[idempotencia de PayPal](https://developer.paypal.com/api/rest/reference/idempotency/).

## Reglas XML y conciliación

El parser de transacciones es independiente del catálogo, preserva ceros iniciales,
limita tamaño/profundidad, rechaza DTD/entidades y respuestas ambiguas. HTTP 200 no
determina el éxito.

- `01`: requiere ID_TX y autorización válidos; un monto presente debe coincidir con
  el importe de aplicación esperado. En DEMO MONTO es obligatorio también en confirmTx.
- `02`: REFUND_REVIEW. El servicio no se completó; revisar el pago capturado.
- `06` recibido en sendTx: UNKNOWN; no atribuir automáticamente un duplicado a esta compra.
- `06` en confirmTx DEMO: MANUAL_REVIEW bajo la política final de aceptación
  exclusiva de `01`; preservar evidencia/identificadores y revisar humanamente.
  Las simulaciones locales históricas conservan su comportamiento anterior.
- `70` en confirmTx: REFUND_REVIEW, no aplicado.
- Códigos no clasificados (`55`, `101`, entre otros): MANUAL_REVIEW; no se inventa su significado.
- HTTP 4xx: MANUAL_REVIEW; el XML se conserva como diagnóstico, nunca acredita.
- XML inválido, HTTP 5xx o timeout: UNKNOWN; nunca reenvío automático de sendTx.
- Consulta confirmTx desde **62 segundos** después de sendTx, antes de **24 horas**.
  Máximo cinco intentos persistentes de confirmación, con esperas de 62 segundos,
  5 minutos, 15 minutos, 1 hora y 4 horas. Al agotar el límite o vencer la ventana,
  pasa a MANUAL_REVIEW. Reiniciar no reinicia los contadores.

Las reglas de 62 segundos, 24 horas y uso de los mismos parámetros se comprobaron
en la colección de la [especificación oficial PuntoRed](https://documenter.getpostman.com/view/19876210/Uz5MFtdn),
sección confirmTx, el 15 de octubre de 2026.

Un pago capturado con servicio fallido **no se presenta como cancelado ni reembolsado**.
La base y UI conservan la captura y solicitan revisión. No se implementó un endpoint
de reembolso automático ni se ejecutaron reembolsos. Hace falta definir responsables,
permisos administrativos del servidor, política y reconciliación de reembolsos.

## Configuración de pruebas manuales

No reemplazar tu `.env` ni tus datos existentes con las plantillas. Editar únicamente
las nuevas variables de `backend/.env` cuando quieras probar manualmente:

```dotenv
PAYPAL_BASE_URL=https://api-m.sandbox.paypal.com
DIGITAL_ORDERS_ENABLED=true
GESTOPAGO_TX_MODE=simulated
DIGITAL_POLICY_FILE="C:/Users/EL BETO/mi_app/backend/data/digital-policy.local.json"
```

El archivo local debe contener únicamente los productos revisados. La plantilla
`digital-policy.example.json` es `{}` deliberadamente: no habilita productos por accidente.
Para un producto real del catálogo, agrega una entrada con clave igual a su idProducto:

| Campo | Valor que debes revisar |
| --- | --- |
| `confirmed` | `true` después de revisar el producto y la política comercial. |
| `idServicio`, `tipoFront`, `idCatTipoServicio` | Enteros exactos del producto actual del catálogo. |
| `input` | `phone` para recarga de teléfono de 10 dígitos; `reference` para recibo. |
| `pricing` | `catalog-price` con tipoFront 1; `bill-plus-catalog-commission` con tipoFront 2. |
| `merchantFeeCents` | Comisión adicional que **tú** apruebas, en centavos, incluso si decides que sea 0. |
| `referenceMinLength`, `referenceMaxLength` | Solo para recibos; límites confirmados, 1 a 100; únicamente dígitos en esta entrega. |
| `minBillCents`, `maxBillCents` | Solo para recibos; límites de pago aprobados, en centavos. |

En recargas se cobra precio del catálogo más comisión adicional. En recibos se cobra
monto del recibo más comisión del catálogo más comisión adicional. Esa política se
habilita **por producto**; no se presupone que sea válida para todo el catálogo.
Se conservan las reglas de la cotización en el snapshot de producto y los importes.
En `simulated`, también se conserva `simulationCatalog` con la fecha real y antigüedad
del catálogo utilizado; la app indica que el precio procede de los datos guardados.
No se actualizan fechas artificialmente ni se modifica la cuota del proveedor. Sin
snapshot completo o sin política revisada, la compra sigue bloqueada. El flujo PayPal
permanece exclusivamente Sandbox. Las consultas generales de catálogo y todas las
cotizaciones DEMO leen exclusivamente SQLite; nunca actualizan el proveedor. Las imágenes
mantienen su funcionamiento independiente. Ver [CATALOGO.md](CATALOGO.md).

No se habilitan categorías 10/11 con teléfono fijo especial, tipos distintos de 1/2,
productos con dígito verificador ni referencias alfanuméricas. No hay un formulario
genérico que envíe operaciones incompletas para todos los productos.

Después de editar `.env`/política, reinicia **la instancia existente** del backend
(Ctrl+C en su terminal, luego `npm start`) e inicia sesión otra vez en Flutter para
obtener el permiso nuevo. No abras un segundo servidor en el puerto 3000.

La app se actualiza desde la raíz con tu comando habitual:

```powershell
flutter run --dart-define-from-file=app_config.local.json
```

En la app: Servicios → producto → Consultar compra digital → cotizar → PayPal Sandbox
→ volver → Verificar. El historial está en **Compras digitales**. No requiere carrito
físico, ubicación de entrega ni reutiliza el checkout pendiente de productos físicos.

## Datos pendientes para ampliar sendTx fuera del caso DEMO permitido

- KEY AES y IV **de tu cuenta**, Base64, mediante un archivo local seguro o gestor de
  secretos; nunca pegarlos en chats, Dart ni archivos versionados. Variables reservadas:
  El adaptador DEMO solo utiliza `GESTOPAGO_DEMO_AES_KEY_BASE64` y
  `GESTOPAGO_DEMO_AES_IV_BASE64`, sin fallback a las variables generales.
- Valor autorizado de `unidad` (sucursal/unidad comercial, no cantidad): `GESTOPAGO_UNIDAD`.
- Contrato exacto de `random`, formato/longitud/unicidad y ventana de UPC, zona horaria y
  formato de horaLocal. La descripción de horaLocal dice milisegundos pero el ejemplo
  usa `yyyyMMddHHmmss`; UPC y random tienen descripciones ambiguas.
- Matriz tipoFront/categoría, teléfonos fijos y prioridad de excepciones, referencia,
  dígito verificador, PIN y campos adicionales. Tipos como CashIn/transferencias no se
  habilitan con el formulario de una recarga.
- Correspondencia de MONTO/COMISION de la respuesta con el monto aplicado, la comisión
  del proveedor y el precio al cliente; validar ejemplos oficiales coherentes.
- Entorno y productos de prueba expresamente autorizados por GestoPago, fondos de
  prueba y vectores de cifrado. La URL de GestoPago **no se asume Sandbox** por su nombre.
- Política de duplicados (06 puede corresponder a una operación previa), evidencias
  exigidas por el proveedor, límites, cobros, impuestos, reembolsos y conciliación.

El Bearer, la contraseña de autenticación y la API key opcional **no sustituyen** KEY/IV.
Los tokens de ejemplo de la documentación no se copiaron a la configuración.

## Antes de producción

Conectar un adaptador real solo después de validar lo anterior, guardar de forma segura
el payload/sobre cifrado original y su versión de clave, reutilizar autenticación/API key,
definir timeouts propios de transacciones y comprobar saldo antes del cobro (sin asumir
que el saldo no cambiará concurrentemente). Nunca conectar PayPal Sandbox a operaciones
reales. Añadir webhook PayPal validado, conciliación de pagos/reembolsos desatendida,
roles administrativos en servidor, métricas sin PII, backups/ACL de SQLite, protección y
retención de referencias/PIN y plan de recuperación.

Revisar también los riesgos heredados: correo/contraseñas administrados parcialmente en
Flutter, credenciales SMTP de compilación local, checkout físico con almacenamiento JSON
y autoridad de usuarios/stock local. Esta entrega no los convierte en un sistema apto
para producción ni cambia su comportamiento sin una migración acordada.

## Validación automatizada

Desde `backend`: `npm test`. Desde la raíz: `flutter test --no-pub` y
`flutter analyze --no-pub`. Las pruebas cubren precio/propiedad/idempotencia, PayPal
COMPLETED/asociación/moneda, unicidad y rollback, reinicio SQLite, competencia entre
trabajadores, timeout/06/02/70/ventanas temporales, AES, XML, getBalance con transporte
simulado, bloqueo real, formulario, comprobante, sesión, historial y regresiones físicas.

No se instalaron nuevas dependencias, no se editaron `.env` ni configuraciones locales
con secretos y no se abrió la base real de usuarios para ejecutar las pruebas.

Resultado de la entrega simulada anterior: 62 pruebas Node y 51 pruebas Flutter aprobadas. El analizador
no encuentra errores ni warnings; devuelve 7 observaciones informativas heredadas en
`mail_helper.dart`, `main.dart`, `editar_usuario_page.dart` y `productos_admin_page.dart`.
El comando analyze devuelve código 1 por esas observaciones. `git diff --check` pasa.

## Comprobante con autorización de prueba y leyenda del servicio

Las compras con `fulfillment_mode=simulated` y captura PayPal verificada incluyen
`receipt.testAuthorization`, un string de diez dígitos presentado como
**Número de autorización (prueba)**. Es una referencia de presentación de la app:
no se usa como UPC, ID_TX, NUM_AUTORIZACION ni evidencia de entrega del proveedor.
El estado y los identificadores auténticos del proveedor conservan su significado.

Al registrar la captura, la misma transacción guarda el comprobante en
`digital_orders.product_json.receiptPresentation`. No requiere tablas ni migraciones
nuevas en SQLite o PostgreSQL. Para compras antiguas pagadas sin ese campo, la
presentación deriva el mismo número de los identificadores ya persistidos, sin
reescribir la orden, reenviar solicitudes ni volver a cobrar.

`receipt.legend` utiliza el campo `legend` del producto guardado al cotizar; cuando
falta, usa instrucciones locales sin inventar teléfonos ni condiciones legales.
El comprobante mantiene la leyenda y el número al reabrir el historial. En modo
`demo` nunca genera una autorización de prueba: continúa mostrando únicamente
la autorización auténtica recibida del proveedor. Las leyendas del catálogo son
información del servicio y no confirman su entrega.
