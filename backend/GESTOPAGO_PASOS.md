# Revisar Gestopago paso a paso

Las correcciones de envío, lectura XML y control de errores están en el código.
El resultado `01` lo decide PuntoRed; ningún cambio local puede garantizarlo ni
convertir un `55` en una operación aceptada. No se hicieron solicitudes reales,
capturas PayPal ni cambios de credenciales durante esta corrección.

## 1. Ejecutar la revisión local sin enviar nada

1. Abre el proyecto en **Visual Studio Code**.
2. En la barra superior, pulsa **Terminal > Nueva terminal**.
3. Copia y pega estos comandos y presiona Enter:

```powershell
cd "C:\Users\EL BETO\mi_app\backend"
npm run gestopago:check
```

El comando solo lee la configuración. No autentica, no consulta Gestopago,
no abre SQLite y no modifica `.env`. Verás `OK` o `PENDIENTE` por variable,
sin que se impriman sus valores. Si muestra `simulated`, el envío remoto de
nuevas compras no está habilitado. Un perfil válido localmente no demuestra
que la cuenta remota sea DEMO.

## 2. Localizar el archivo sin publicar secretos

1. Presiona **Ctrl+P** dentro de VS Code.
2. Escribe **backend/.env** y presiona Enter.
3. Busca con **Ctrl+F** el nombre que el diagnóstico marcó `PENDIENTE`.
4. No compartas capturas de ese archivo ni pegues claves en chats.

En la revisión anterior faltaban estos dos campos sin secretos:

```dotenv
GESTOPAGO_DEMO_BASE_URL=https://gestopago.portalventas.net/sistema
GESTOPAGO_DEMO_CONFIRMED=false
```

El segundo debe mantenerse `false` hasta confirmar con quien entregó el acceso que
esa cuenta, dispositivo y llaves son de DEMO. No cambies el modo a `demo` ni copies
credenciales generales como sustituto. No reemplaces KEY/IV o clave de auditoría
si ya hay compras: las órdenes guardadas están ligadas al perfil y a su cifrado.
Las variables necesarias están descritas en [GESTOPAGO_DEMO.md](GESTOPAGO_DEMO.md).

## 3. Confirmar el acceso y el código 55

Envía a tu profesor o contacto de PuntoRed este texto, sin adjuntar contraseñas ni tokens:

> Al llamar sendTx recibo HTTP 200, CODIGO 55, TEXTO "Origen Valido" y
> NUM_AUTORIZACION -1. ¿Cuál es la definición oficial del código 55?
> ¿Los accesos que me proporcionaron corresponden a una cuenta y dispositivo DEMO?
> ¿Está autorizado el caso producto 582, servicio 133, teléfono 5555555551,
> unidad 083? ¿La cuenta requiere X-API-Key?

El código 55 no está definido en la copia de documentación del proyecto. No
significa `01` y el sistema lo conserva para revisión, sin nuevas peticiones automáticas.
El endpoint sendEcho tiene una advertencia documental de máximo una consulta por
minuto. No lo uses repetidamente para intentar desbloquear otras operaciones.

## 4. Cargar el código corregido

1. En la terminal donde estaba `npm start`, presiona **Ctrl+C** para detener esa instancia.
2. En esa misma terminal, dentro de `backend`, ejecuta:

```powershell
npm start
```

3. En la terminal donde se ejecuta Flutter, presiona **R mayúscula** para reiniciar
   la aplicación. Vuelve a iniciar sesión si lo solicita.

No es necesario cambiar el esquema ni ejecutar migraciones para esta corrección.
No habilites el actualizador del catálogo: mantiene su configuración separada y
requiere aprobación previa. Reiniciar un backend con DEMO habilitado puede recuperar
trabajos pagados pendientes; el modo actual se conserva y no se habilita automáticamente.

## 5. Cuando exista autorización DEMO y respuesta oficial

Después de revisar la cuenta y configurar explícitamente el perfil, la primera prueba
autorizada se realiza con el flujo normal de la app: catálogo vigente, producto 582,
teléfono fijo de prueba, PayPal Sandbox y verificación del pago. No reenviar una
operación incierta desde Postman ni crear otra compra para resolverla.

- `01` con identificadores e importe correctos: operación aceptada.
- `55` u otro código no clasificado: revisión manual; se conserva el comprobante.
- 401/403: revisión manual; no se repite el envío ni se crean ciclos de autenticación.
- Timeout: hasta cinco confirmaciones con pausas crecientes, sin otro sendTx.
- Actualizar la pantalla solo lee el estado guardado; no ejecuta otro cobro.

No elimines `gp_demo_operation` de Postman para resolver un resultado incierto:
conserva UPC y parámetros originales para la conciliación autorizada.

## Verificaciones de la corrección

123 pruebas del backend y 55 pruebas Flutter aprobadas, con proveedores falsos y
bases temporales. El analizador conserva siete avisos informativos anteriores.
No hay migraciones nuevas ni cambios a las credenciales o los datos locales.
Se mantienen la idempotencia PayPal, el sobre cifrado original, los límites de
catálogo y la restricción exclusiva al caso DEMO autorizado.
