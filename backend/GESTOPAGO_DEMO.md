# Gestopago DEMO: configuración y primera compra

El catálogo se lee únicamente del almacenamiento local del backend, también en DEMO.
Si tiene más de 24 horas o no está completo, no se permite cotizar una compra DEMO.
Entrar, cotizar o comprar no llama a `getProductList`. Su actualizador es independiente,
deshabilitado por defecto y no se inicia con `npm start`: ver [CATALOGO.md](CATALOGO.md).

El modo `demo` envía solicitudes HTTP a Gestopago **cuando el operador inicia el backend
y el usuario confirma un pago Sandbox**. `simulated` conserva el proveedor local.
Esta implementación se probó con transportes falsos: no se inició el servidor del proyecto,
no se capturaron pagos ni se enviaron transacciones durante el desarrollo.
No se modificó `.env`, sus secretos ni la base de datos existente.

## Perfil explícito del backend

Agrega a `backend/.env` las variables de la plantilla `.env.example`, sin sustituir
las configuraciones existentes. Los secretos nunca van en Dart, Postman exportado o Git.
Las variables `GESTOPAGO_*` generales siguen sirviendo al catálogo; **no habilitan DEMO**.

| Variable | Configuración requerida |
| --- | --- |
| `DIGITAL_ORDERS_ENABLED` | `true` cuando quieras habilitar compras manuales. |
| `GESTOPAGO_TX_MODE` | `demo`; `simulated` conserva la simulación y pausa las tareas DEMO; `disabled` detiene compras/procesamiento. |
| `PAYPAL_BASE_URL` | Exactamente `https://api-m.sandbox.paypal.com`; mantener credenciales Sandbox existentes. |
| `GESTOPAGO_DEMO_CONFIRMED` | `true` solo tras verificar que las credenciales y fondos son DEMO autorizados. |
| `GESTOPAGO_DEMO_BASE_URL` | Exactamente `https://gestopago.portalventas.net/sistema`. |
| `GESTOPAGO_DEMO_DISTRIBUIDOR_ID` | Distribuidor de la cuenta DEMO autorizada. |
| `GESTOPAGO_DEMO_CODIGO_DISPOSITIVO` | Dispositivo DEMO correspondiente. |
| `GESTOPAGO_DEMO_PASSWORD` | Contraseña de autenticación DEMO. |
| `GESTOPAGO_DEMO_API_KEY` | Opcional; dejar vacía si el acceso no la requiere. |
| `GESTOPAGO_DEMO_AES_KEY_BASE64` | KEY AES de ese perfil: 32 bytes, Base64 canónico. |
| `GESTOPAGO_DEMO_AES_IV_BASE64` | IV correspondiente: 16 bytes, Base64 canónico. |
| `GESTOPAGO_DEMO_UNIDAD` | Cadena `083`, nunca número convertido a 83. |
| `GESTOPAGO_DEMO_TIMEZONE` | Zona IANA explícita; `America/Mexico_City` para el caso local probado. |
| `GESTOPAGO_DEMO_AUDIT_KEY_BASE64` | Clave propia aleatoria de 32 bytes Base64 para cifrar evidencia local. Conservarla con el respaldo. |
| `DIGITAL_SCHEMA_V2_APPROVED` | `true` solamente después de revisar y respaldar la migración siguiente. |

El backend obtiene/renueva el Bearer con el cliente existente y **estas credenciales
DEMO separadas**; no necesita copiar un token temporal de Vault. Vault es de Postman,
Node no lo lee. KEY/IV se obtienen del perfil DEMO confirmado por el proveedor, no se
derivan del token ni se inventan. La clave de auditoría es distinta y sí se genera
localmente con un gestor de secretos o `crypto.randomBytes(32)`; no compartir su salida.
Ningún valor secreto fue incorporado a las plantillas.

El token DEMO obtenido se guarda automáticamente en `backend/.env` como
`GESTOPAGO_DEMO_TOKEN`, con los sufijos `_OBTAINED_AT`, `_EXPIRES_AT`, `_PROFILE`
y `_REJECTED`. Se reutiliza 24 horas, también después de reiniciar el backend.
La primera operación que necesite un token vencido lo renueva; no se programan
solicitudes remotas automáticas fuera del flujo existente. Un token rechazado
por el proveedor se invalida de forma persistente para obtener otro en una consulta
posterior: esto nunca repite `sendTx` automáticamente. Las variables del token
son independientes de `GESTOPAGO_TOKEN` del catálogo y no cambian la huella de
las compras DEMO ya guardadas. No es necesario completarlas manualmente.

## Caso y contrato admitidos

Solo producto **582**, servicio **133**, teléfono **5555555551**, unidad **083**.
Se requiere catálogo completo, reciente (menos de 24 h), tipoFront 1, categoría 2,
sin dígito verificador y precio **$10.00 MXN**. No se reutilizan las políticas de
recargas simuladas de $200. El perfil DEMO fija comisión adicional cero; otros productos
no son comprables remotamente. El catálogo existente solo aporta metadatos/importe:
sus credenciales nunca se usan para autenticación de transacciones DEMO.

Se reutiliza el caso público y el formato que ya funcionó en tu Postman:

- `horaLocal`: `yyyyMMddHHmmss`, generado con el reloj del backend y zona configurada.
- `random`: milisegundos de la fecha (0–999) seguidos de `_rand`, como el pre-request oficial.
- `upc`: 15 caracteres alfanuméricos (`D` y 14 hexadecimales aleatorios), dentro del
  límite publicado 3–15. Se reserva UNIQUE en SQLite antes del envío; una colisión
  se regenera solo antes de enviar. No se usa la orden UUID como UPC.
- JSON UTF-8 → AES-256-CBC con PKCS#7 → Base64. POST form-urlencoded con `random`
  y `signed` a `/service/sendTx.do`. Bearer privado y API key solo si se configuró.
- Confirmación: POST `/service/confirmTx.do` con el mismo sobre original, desde
  **62 segundos** del envío y antes de **24 horas**. No se crea otro UPC ni se recifra.

Fuente previamente revisada y disponible en la colección local:
[especificación PuntoRed, sendTx y confirmTx](https://documenter.getpostman.com/view/19876210/Uz5MFtdn).
No se consultó al proveedor durante estas pruebas. La descripción general de horaLocal
menciona milisegundos; se adopta el formato de 14 dígitos del ejemplo ya probado.
Esto solo autoriza ese caso DEMO, no permite generalizar reglas a productos reales.

## Migración SQLite 002: revisar antes de iniciar

Impacto: reconstruye `digital_orders` y `gestopago_attempts` para aceptar `demo`,
añade perfil inmutable por compra/intento, mensaje y unicidad de ID_TX entre intentos DEMO,
y crea `gestopago_events` para conservar cada resultado. Copia todas las filas
anteriores sin cambiar sus modos `simulated`, importes, estados ni identificadores.
Mantiene pagos, tareas, claves foráneas e idempotencia. Se ejecuta en una transacción;
si falla `foreign_key_check`, revierte. No altera SQLite de Flutter ni pedidos físicos.

1. Detén la instancia existente del backend (Ctrl+C) y revisa
   `src/db/migrations/002_demo.sql`. No abras otro servidor en el puerto 3000.
2. Desde `backend`, ejecuta `node scripts/digital_schema_check.js` para revisar
   versión, conteos e integridad sin imprimir datos de usuarios y sin migrar.
3. Con el backend detenido, respalda `backend/data` completo (incluyendo SQLite,
   WAL/SHM si existen y las configuraciones locales) en una ubicación privada.
   Conserva el respaldo de forma separada del repositorio.
4. Prueba primero sobre una **copia**: desde `backend`, usando la ruta de tu copia:

   ```powershell
   node --input-type=module -e "import {openDigitalDatabase} from './src/db/digital_database.js'; const db=openDigitalDatabase(process.argv[1],{allowUpgrade:true}); db.close();" "C:/ruta/privada/copia-digital.sqlite"
   node scripts/digital_schema_check.js "C:/ruta/privada/copia-digital.sqlite"
   ```

5. Compara conteos y comprueba integridad. Cuando apruebes el resultado, configura
   `DIGITAL_SCHEMA_V2_APPROVED=true`; al siguiente inicio se actualizará la base original.
   Una base v1 sin esa aprobación bloquea el módulo digital, conservando el checkout físico.
   Una base nueva vacía se crea directamente hasta v2. No se ejecutó esta migración
   sobre tus datos actuales durante la implementación.

## Primera transacción manual autorizada

1. Completa el perfil separado y revisa la migración anterior. Antes de arrancar en
   DEMO, revisa compras digitales pendientes: el trabajador recuperará las tareas
   **ya pagadas** de ese mismo perfil. Para inspeccionar sin procesar usa
   `DIGITAL_ORDERS_ENABLED=false`.
2. Confirma la cuenta/fondos DEMO con el proveedor/profesor, activa `CONFIRMED=true`,
   `GESTOPAGO_TX_MODE=demo` y `DIGITAL_ORDERS_ENABLED=true`. Inicia **una instancia**
   desde `backend` con `npm start`. Estos pasos sí permiten solicitudes al proveedor.
3. Actualiza Flutter desde la raíz con
   `flutter run --dart-define-from-file=app_config.local.json`; inicia sesión.
4. Servicios → producto 582/servicio 133 → Comprar servicio. Debe indicar
   **Gestopago DEMO**, teléfono fijo 5555555551 y total $10.00 MXN. Si el catálogo
   no coincide, se bloquea la compra; no cambies IDs/importe para forzarla.
5. Crea la cotización, pulsa **Abrir PayPal Sandbox** y autoriza con la cuenta
   compradora Sandbox. Vuelve y pulsa **Verificar pago y continuar** una vez.
   Este botón conserva la captura Sandbox actual y valida importe, moneda y
   asociación desde el servidor. Solo una captura COMPLETED encola el envío.
6. El trabajador envía sendTx una vez; la pantalla consulta el resultado.
   Para éxito DEMO exige XML `01`, ID_TX/autorización válidos y MONTO=10.00.
   Compara esos IDs con la respuesta y revisa el comprobante en Compras digitales.
7. Con `UNKNOWN`, conserva la orden y espera la conciliación automática con confirmTx.
   No borres la base, no generes otra compra ni reenvíes el sobre con Postman.

## Resultados, evidencia y límites

HTTP 200 por sí solo no aprueba. `02` o confirmTx `70` requieren revisión de reembolso.
`06` en sendTx es incierto. Según la política final de esta aplicación, confirmTx
`06` pasa a revisión manual con sus identificadores originales; solo `01`, IDs
válidos y MONTO coincidente permiten completar DEMO. Esto no redefine el código
documentado del proveedor. Códigos no clasificados
(incluidos `55` y `101`) y HTTP 4xx pasan a `MANUAL_REVIEW`, conservando el resultado.
El código `55` no tiene significado definido en la documentación disponible: no se
interpreta como éxito ni como servicio no aplicado. HTTP 5xx, XML inválido, timeout o
desconexión van a `UNKNOWN`, sin reenvío automático de sendTx.
Un fallo antes de despachar sendTx o un perfil distinto pasan a `MANUAL_REVIEW`.
Las confirmaciones tienen un máximo persistente de cinco intentos: primera espera
de 62 segundos; después 5 minutos, 15 minutos, 1 hora y 4 horas entre intentos fallidos.
Son pausas de seguridad de la aplicación, no límites declarados por PuntoRed.
Los intentos interrumpidos también cuentan y reiniciar no restablece el contador.
Al agotar los intentos o la ventana de 24 h se requiere revisión manual.
Solo el JSON documentado `success:false, token:EXPIRED` invalida el token del envío
DEMO; un 403 genérico no provoca otra autenticación. Ningún rechazo 401/403 se
reintenta automáticamente mediante sendTx o confirmTx.
Como control conservador, un ID_TX ya usado
en DEMO nunca acredita otra compra, incluso tras cambiar el perfil; un conflicto
requiere revisión. No hay reembolso automático.

Se conserva el sobre y payload originales cifrados con AES-256-GCM usando la clave
local de auditoría, además de cada XML/estado HTTP y resultado normalizado cifrados.
La respuesta pública incluye modo, estado, código, TEXTO, UPC, ID_TX, autorización,
estado HTTP, error seguro y progreso de conciliación;
no expone saldo, PIN, signed ni credenciales. Los datos de aplicación del caso DEMO
y los IDs de comprobante siguen en columnas locales: proteger permisos y respaldos.
No hay logs con payloads ni errores internos del transporte.

La huella del perfil evita procesar una compra con credenciales/configuración distintas.
Cambiar variables de configuración/credenciales `GESTOPAGO_DEMO_*` requiere revisar compras pendientes;
las variables automáticas `GESTOPAGO_DEMO_TOKEN*` están excluidas de esa huella.
no existe rotación automática de claves ni herramienta administrativa de reproceso.

Guía paso a paso para revisar la configuración sin red ni pagos:
[GESTOPAGO_PASOS.md](GESTOPAGO_PASOS.md). El comando `npm run gestopago:check` identifica
variables pendientes sin mostrar sus valores, modificar archivos o consultar al proveedor.
Conservar la clave de auditoría: perderla impide recuperar los sobres de conciliación.
Las compras históricas simuladas siguen usando su simulador incluso al activar DEMO.
Volver a `simulated` pausa los envíos/confirmaciones de compras DEMO sin convertirlas
ni borrar sus tareas. Reanúdalas con el mismo perfil antes de vencer las 24 horas;
después se requiere revisión. Reinicia el proceso para aplicar cambios de entorno.
La cotización `simulated` utiliza el catálogo completo guardado y la política local
del producto, aunque ese snapshot tenga más de 24 horas. No refresca el catálogo,
no altera su fecha y conserva su procedencia en el comprobante. Esta excepción
de prueba no se aplica a DEMO, que sigue exigiendo un catálogo vigente.

La URL compartida no demuestra por sí misma que la cuenta sea DEMO: la confirmación
del operador es indispensable. El contrato recibido no aporta una verificación
criptográfica del ambiente; el software aplica perfil separado, host fijo, allowlist
estricta y PayPal Sandbox. Producción, otros servicios, reembolsos automáticos,
webhooks PayPal y conciliación desatendida de pagos quedan fuera de esta entrega.

## Pruebas sin proveedores

`npm test` bloquea fetch externo y utiliza mocks/inyección para proveedores;
`flutter test --no-pub` verifica DTO, formulario fijo, comprobantes e historial.
Las migraciones se prueban solamente en memoria/archivos temporales. También se
ejecutan las regresiones PayPal y del modo simulado. No se agregaron dependencias.

Resultado de esta entrega: **83 pruebas Node y 54 pruebas Flutter aprobadas**.
La ampliación de persistencia diaria del token añade 12 pruebas: **95 pruebas Node
aprobadas**, sin llamadas a proveedores. Esa ampliación no modifica Flutter ni SQLite.
`flutter analyze --no-pub` conserva 7 observaciones informativas previas en
`mail_helper.dart`, `main.dart`, `editar_usuario_page.dart` y `productos_admin_page.dart`;
sin errores ni advertencias nuevas. El analizador devuelve 1 por esas observaciones.

## Archivos de esta implementación

Nuevos:

- `backend/src/services/gestopago_demo_supplier.js`: perfil separado, allowlist, cifrado,
  transporte DEMO y protección de evidencia.
- `backend/src/db/migrations/002_demo.sql`: ampliación de modos y registro de auditoría.
- `backend/scripts/digital_schema_check.js`: revisión de esquema/conteos en solo lectura.
- `backend/demo.test.js`: 17 pruebas DEMO, migraciones y controles de seguridad.
- `backend/GESTOPAGO_DEMO.md`: esta guía de configuración y operación.

Actualizados:

- `backend/server.js`: selección del proveedor y habilitación explícita del trabajador DEMO.
- `backend/src/db/digital_database.js`: migraciones versionadas con revisión de v1 y rollback.
- `backend/src/repositories/digital_orders.js`: persistencia de modo/perfil y comprobantes.
- `backend/src/services/digital_orders.js`: cotización del caso permitido y preflight antes de PayPal.
- `backend/src/services/gestopago_client.js`: invalidación de token sin repetir transacciones.
- `backend/src/services/gestopago_transaction_xml.js`: TEXTO y campos formateados adicionales.
- `backend/src/workers/digital_fulfillment.js`: despacho por modo persistido, evidencia,
  resultados inciertos, conciliación e idempotencia.
- `backend/.env.example`: variables nuevas sin valores secretos.
- `lib/models/pedido_digital_model.dart`: compatibilidad de modos e historial anterior.
- `lib/services/gestopago_service.dart`: mensajes para perfil/caso/pausa DEMO.
- `lib/screens/compra_servicio_page.dart`: teléfono DEMO fijo y entorno visible.
- `lib/screens/resultado_servicio_page.dart`: resultado real, código, mensaje e identificadores.
- `lib/screens/pedidos_digitales_page.dart`: modo explícito por compra del historial.
- `test/pedidos_digitales_test.dart`: 3 pruebas nuevas de modelo, formulario y comprobante DEMO.
- `README.md`, `backend/README.md`, `backend/COMPRAS_DIGITALES.md` y
  `backend/postman/README.md`: documentación alineada con el adaptador nuevo.

Se reutiliza `gestopago_crypto.js` sin cambiar el algoritmo ni sus claves.
Los archivos PayPal, la base SQLite de Flutter y los pedidos físicos no se modificaron
para esta integración. El resto de cambios previos del espacio de trabajo se conservó.
