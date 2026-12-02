# Gestopago DEMO: validacion estricta y conservacion de operaciones

Esta entrega solo cambia archivos locales de Postman, pruebas y fixtures. No se
hicieron solicitudes HTTP externas, compras, capturas PayPal ni cambios de SQLite
o credenciales. Los scripts no llaman `pm.sendRequest` ni renuevan el token.

La validacion conserva el caso producto 582, servicio 133, telefono de prueba
5555555551 y unidad string 083. Una validacion local correcta no garantiza codigo
01 ni confirma que las claves correspondan a la cuenta DEMO del proveedor.

## Actualizar lo existente sin perder el historial

**No importar encima de la coleccion anterior, no reemplazar sus variables y no
borrar ni vaciar gp_demo_operation.** No eliminar la peticion ni su historial.

1. En VS Code, presionar **Ctrl+P**, escribir
   `backend/postman/gestopago-demo-prerequest.js` y presionar Enter.
2. Copiar el archivo completo con **Ctrl+A > Ctrl+C**.
3. En Postman abrir la peticion anterior **sendTx - caso DEMO documentado**.
4. Abrir **Scripts > Pre-request**. Dentro del editor, **Ctrl+A > Ctrl+V > Ctrl+S**.
   Esto reemplaza solamente el codigo del script, no las variables ni el historial.
5. No modificar Body, Auth ni Vault. El Body conserva x-www-form-urlencoded con
   `random={{gp_random}}` y `signed={{gp_signed}}`.
6. Abrir la consola con **Ctrl+Alt+C**. En esta peticion actualizada, **Send solo
   ejecuta una validacion local y omite el envio mediante skipRequest**. Puede
   quedar visible una respuesta antigua: no es una respuesta nueva del proveedor.

La accion anterior lee exclusivamente `gp_demo_operation`; nunca genera una
operacion sustituta. Si no existe o esta mal formada, muestra un codigo seguro y
omite la peticion. Aunque `gp_demo_send_authorized` estuviera en true, esta accion
de conservacion no vuelve a enviar la operacion anterior.

Con una operacion incierta, detenerse aqui y conservar sus parametros para la
conciliacion autorizada. La validacion no conoce su resultado. No cambiar KEY/IV
para intentar reenviarla: recalcular el cifrado con otras claves no demuestra que
se conserve el signed del envio anterior. El backend conserva su sobre original
por separado; esta correccion no cambia su mecanismo confirmTx.

## Coleccion v2: tres acciones independientes

`Gestopago-Demo.postman_collection.json` contiene la coleccion nueva
**Gestopago - DEMO validacion estricta v2**. Si se importa, usar una **coleccion
nueva con nombre distinto** y conservar la original. No elegir reemplazar o
actualizar una coleccion existente. La coleccion nueva empieza sin operaciones,
con todos los permisos deshabilitados; no contiene claves ni tokens exportados.

| Peticion | Datos utilizados | Comportamiento |
| --- | --- | --- |
| sendTx - caso DEMO documentado | gp_demo_operation | Valida la operacion anterior, nunca la envia ni la modifica. |
| Preparar nueva operacion DEMO - local sin envio | Parametros DEMO fijos y autorizacion explicita | Guarda gp_demo_prepared_operation por separado y siempre omite HTTP. |
| Enviar nueva operacion DEMO - una sola vez | gp_demo_prepared_operation | Por defecto valida y omite. Solo permite el envio manual explicitamente autorizado una vez. |

No copiar la operacion pendiente a otra variable para hacerla pasar por una nueva
preparacion. El resultado incierto requiere conciliacion, no otra venta.

## Preparar una nueva operacion: solo despues de autorizacion

Estas instrucciones son para una futura prueba DEMO autorizada; no es necesario
seguirlas para instalar ni probar localmente esta correccion.

1. Confirmar con quien proporciono el acceso que la cuenta y llaves son DEMO y que
   la operacion anterior ya tiene resultado confirmado, o que no existe una previa.
   Los codigos 03/04 no se interpretan automaticamente como permiso para otra venta.
2. En la coleccion v2, abrir **Variables**. Poner `gp_demo_prepare_authorized=true`
   y `gp_demo_previous_result_resolved=true` solo si lo anterior esta confirmado.
3. Revisar `gp_demo_timezone`; su valor inicial es `America/Mexico_City`, igual al
   perfil de backend revisado. No se modifica la zona del equipo ni una hora guardada.
4. Abrir **Preparar nueva operacion DEMO - local sin envio**, con la URL
   `http://127.0.0.1:1/preparar-demo`, y pulsar Send. El script termina con skipRequest:
   solo genera datos locales y los guarda en `gp_demo_prepared_operation`.

La preparacion genera un UPC D + 14 hexadecimales aleatorios, hora de 14 digitos,
random de milisegundos mas `_rand` y los seis campos documentados. `createdAtUtc`
y `timezone` son metadatos externos al payload y no se cifran ni envian al proveedor.
El permiso de preparar se consume y el de enviar queda false. No se consulta Vault.

Si ya hay una preparacion, el script la conserva y bloquea otra: nunca la reemplaza.
Para otra futura operacion confirmada, conservar esta coleccion con su resultado y
crear otra instancia de v2 con nombre unico. No borrar operaciones ni sus marcadores.

## Envio manual futuro, separado y de una sola vez

1. Solo con autorizacion DEMO, revisar la preparacion guardada y las claves del
   acceso correcto en Vault. No pegar valores secretos en el codigo ni en el chat.
2. Activar `gp_demo_send_authorized=true` en Variables de esa coleccion.
3. Abrir exclusivamente **Enviar nueva operacion DEMO - una sola vez**. El destino
   debe ser el POST documentado de sendTx y Body debe contener solo random y signed.
4. La peticion requiere un clic manual Send; no existe envio desde otro script.

Antes del posible envio se consume el permiso y se crea el marcador persistente
`gp_demo_attempted_<UPC>`. Volver a poner el permiso en true no permite reenviar el
mismo UPC. Un timeout tampoco libera el marcador. Conservarlo y conciliar: no
eliminarlo, no crear otro UPC ni reenviar desde la operacion antigua.

El endpoint final lo decide PuntoRed. HTTP 200 no significa operacion aceptada.
La prueba directa de Postman no crea pedidos ni cobra PayPal en nuestra app.

## Validaciones y antiguedad

- Payload con exactamente idProducto, idServicio, telefono, horaLocal, upc, unidad.
- Producto/servicio numericos 582/133; telefono y unidad strings fijos del caso DEMO.
- Hora string de 14 digitos, calendario gregoriano real, bisiestos y reloj 00:00:00
  a 23:59:59. No se normalizan ni sustituyen fechas invalidas.
- UPC string alfanumerico de 3 a 15 caracteres. Random string conforme al adaptador:
  `^(0|[1-9]\d{0,2})_rand$`.
- KEY e IV en Base64 estandar canonico, con padding y bits correctos, sin espacios,
  comillas, saltos o variantes URL-safe; 32 y 16 bytes respectivamente.
- Mismo JSON.stringify, UTF-8, AES-256-CBC/PKCS#7 y Base64 que gestopago_crypto.js.
  signed queda como Base64 sin preaplicar encodeURIComponent: el formulario lo codifica.

Con al menos 24 horas se muestra GP_DEMO_OPERACION_ANTIGUA. Es un umbral de advertencia
local, no una interpretacion del resultado del proveedor. No se cambia hora, UPC ni
random. Para la operacion antigua sin metadatos se estima la antiguedad con la zona
local de la PC usada por la version anterior; no puede reconstruirse otra zona original.
Para una preparacion nueva se usa createdAtUtc y se comprueba su coherencia con la
zona y hora del payload. Por politica local conservadora no se permite enviar una
preparacion de al menos 24 horas; se conserva para revision, sin regenerarla.

## Diagnostico adicional sin envio

Se conserva `gestopago-demo-diagnostico-local.js` para una copia de la peticion en la
misma coleccion, con URL `http://127.0.0.1:1/diagnostico-local`. Reemplazar el pre-request
solo en esa copia, abrir consola y ejecutar. Siempre omite HTTP, no modifica historia
y muestra unicamente GP_DIAGNOSTICO_LOCAL. Compartir solo esa linea, nunca la consola
completa que puede contener cabeceras de solicitudes anteriores.

## Pruebas locales y procedencia de los XML

Desde backend:

```powershell
node --import ./testing/block_provider_network.js --test postman.test.js postman_diagnostico.test.js postman_xml.test.js
```

24 pruebas aprobadas con Vault falso, reloj fijo, almacenamiento en memoria y red
bloqueada. No se abre SQLite ni se lee .env. Se comprueba el cifrado contra
gestopago_crypto.js, historial sin modificaciones, permisos, fechas, Base64, formulario
y ausencia de reenvios. El caso que prueba la autorizacion solo evalua la decision
del pre-request en una VM: no hay transporte HTTP ni transaccion real.

Los archivos `test/fixtures/gestopago-synthetic-01.xml`, `-03.xml` y `-04.xml` son
**sinteticos**, no respuestas recibidas del proveedor. El fixture 03 no define el
significado de ese codigo. No se atribuyen operaciones exitosas a pruebas fabricadas.

Referencias:
- Documentacion PuntoRed disponible en la copia local `.dart_tool/gestopago-postman.json`.
- https://documenter.getpostman.com/view/19876210/Uz5MFtdn#aee8b4c7-06b6-439d-9899-06a74998bb7d
- https://learning.postman.com/docs/tests-and-scripts/write-scripts/postman-sandbox-reference/pm-execution
- https://learning.postman.com/docs/use/send-requests/create-requests/parameters
