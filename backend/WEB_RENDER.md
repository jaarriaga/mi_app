# Android y Web: despliegue gratuito con Render y Neon

## Estado actual

El backend admite `APP_STORAGE=postgres` y conserva el modo local `sqlite`. La
aplicación Flutter mantiene sus pantallas y endpoints: Web usa el servidor;
Android conserva SQFlite por defecto y puede optar por el almacenamiento compartido.
No se borraron ni sobrescribieron las bases Android o SQLite del backend.

Se comprobó la conexión Neon con TLS y se probaron flujos completos en esquemas
temporales: contraseña + OTP, administración, carrito, pago ficticio, pedidos,
incidencias digitales, reinicios, reserva concurrente del catálogo e importación
atómica. Estas pruebas no enviaron correo real ni llamaron PayPal o Gestopago.

Con autorización expresa del propietario, se copiaron al esquema `mi_app` de Neon
los 2 usuarios, 6 productos, 1 pedido físico, 5 órdenes digitales, 7 estados PayPal
y el catálogo de 901 productos, con sus asociaciones y fechas originales.
Las sesiones anteriores y las cachés de tokens no se copiaron: iniciar sesión de
nuevo. Los archivos locales originales permanecen intactos.

**Render todavía no se ha desplegado. Falta autorizar el correo de Google.**

## Qué se guarda en Neon

- Usuarios, hashes scrypt, roles, recuperación, productos, carrito y pedidos físicos.
- Órdenes digitales, capturas, intentos/eventos, comprobantes, UPC y tareas pendientes.
- Catálogo, fechas e intentos de actualización; la lectura de Servicios no llama al proveedor.
- Hashes de sesiones y estado duradero de las operaciones PayPal físicas.
- Metadatos de autenticación Gestopago cuando posteriormente se habilite un perfil autorizado.

La migración `003_postgres.sql` crea tablas dentro de un namespace nuevo. No se
ejecuta sobre SQLite ni borra esquemas existentes. Los procesos de la aplicación
comprueban la versión; no crean ni migran tablas automáticamente al arrancar.

Los importes, capturas y propietarios se verifican en Node. Las transacciones
PostgreSQL usan un mismo cliente, restricciones únicas y bloqueos persistentes.
No se confirma una entrega por recibir HTTP 200, ni por abrir un redirect PayPal.

## 1. Preparar Gmail por HTTPS, sin comprar un dominio

Esta alternativa usa MailApp de una cuenta **Gmail** mediante Google Apps Script.
Los destinatarios pueden usar Gmail, Hotmail u otro correo. El backend no necesita
sockets SMTP ni la contraseña de Gmail para este transporte.

1. Abre https://script.new con tu cuenta Gmail y crea un proyecto llamado
   `Mi App - Correo`.
2. En el editor `Código.gs` / `Code.gs`, sustituye el ejemplo por el contenido
   completo de `backend/google-mail/Code.gs` de este repositorio.
3. En VS Code abre `backend/.env` y localiza `GOOGLE_MAIL_SECRET`. El comando
   `npm run mail:setup` ya preparó un valor privado. Copia solo el valor,
   sin comillas, sin pegarlo en el código ni en mensajes.
4. En Apps Script abre **Configuración del proyecto** (engranaje) y
   **Propiedades del script** / **Script properties**. Añade:
   - Propiedad: `API_SECRET`
   - Valor: el valor privado de `GOOGLE_MAIL_SECRET`.
   Guarda las propiedades.
5. Arriba pulsa **Implementar / Deploy → Nueva implementación / New deployment**.
   Selecciona **Aplicación web / Web app**.
6. Configura **Ejecutar como: Yo / Me** y **Quién tiene acceso: Cualquier persona /
   Anyone**. La protección del envío la realiza el secreto compartido; las peticiones
   sin él se rechazan antes de usar MailApp.
7. Implementa y completa personalmente la autorización de envío de correo que Google
   solicite para tu propio proyecto.
8. Copia la URL terminada en `/exec` y guárdala en `backend/.env`:

```env
GOOGLE_MAIL_WEBAPP_URL="URL_DE_TU_IMPLEMENTACION_TERMINADA_EN_EXEC"
MAIL_TRANSPORT=apps_script
```

No cambies `GOOGLE_MAIL_SECRET`. No copies el archivo `.env` a GitHub. Abrir la URL
con el navegador devuelve `POST_REQUIRED`: es normal, porque solo Node debe enviarla
por POST. No uses la dirección del editor ni una URL terminada en `/dev`.

El relay reserva un identificador antes del envío; una respuesta incierta no provoca
un reenvío automático. Los códigos siguen venciendo a los cinco minutos y siendo de
un solo uso. Google mantiene cuotas diarias; las cuentas personales tienen un límite
publicado de 100 destinatarios diarios, compartido por tus scripts. No se garantiza
la entrega real hasta probar un login desde la aplicación.

Fuentes oficiales: [aplicaciones web](https://developers.google.com/apps-script/guides/web),
[MailApp](https://developers.google.com/apps-script/reference/mail/mail-app),
[cuotas](https://developers.google.com/apps-script/guides/services/quotas).

## 2. Ejecutar y comprobar localmente

Terminal del backend:

```powershell
cd "C:\Users\EL BETO\mi_app\backend"
npm.cmd start
```

Terminal de Flutter:

```powershell
cd "C:\Users\EL BETO\mi_app"
& "C:\src\flutter_windows_3.47.3-stable\flutter\bin\flutter.bat" run -d chrome --web-port=5173 --dart-define=APP_BACKEND_URL=http://localhost:3000
```

Inicia sesión de nuevo con una cuenta importada y confirma el código que llegue.
Comprueba productos, carrito, historial y administración. No hace falta efectuar un
pago para comprobar el login. Si autorizas después una compra, usa solo PayPal Sandbox.

**No compilar Web con `app_config.local.json`.** El flujo Android antiguo conserva
esa configuración privada; Web guarda cuentas y correo exclusivamente en Node.

En desarrollo se permiten orígenes localhost. La versión publicada utiliza el mismo
origen HTTPS de Render y rechaza backends HTTP/locales desde una página HTTPS.
La ubicación necesita permiso del navegador; en Web no se invoca el geocodificador
nativo. Los popups PayPal se abren con una acción explícita del usuario.

## 3. Llevar las variables privadas a Render

Después de configurar la URL del correo, desde `backend` ejecuta:

```powershell
npm.cmd run render:env
```

Esto prepara **`backend/.env.render.local`**, excluido de Git y del Docker build.
Solo muestra los nombres que falten, nunca los valores. Contiene las siete variables
privadas solicitadas por el Blueprint:

| Variable | Uso |
| --- | --- |
| `DATABASE_URL` | Conexión privada a Neon |
| `APP_ADMIN_EMAIL` | Administrador inicial si la base es nueva |
| `APP_ADMIN_PASSWORD` | Contraseña inicial; no restablece cuentas importadas |
| `PAYPAL_CLIENT_ID` | App PayPal Sandbox |
| `PAYPAL_CLIENT_SECRET` | Secreto PayPal Sandbox |
| `GOOGLE_MAIL_WEBAPP_URL` | URL de tu Apps Script `/exec` |
| `GOOGLE_MAIL_SECRET` | Debe coincidir con la propiedad `API_SECRET` de Google |

Copia los valores únicamente al panel **Environment** de tu servicio Render o a los
campos privados que solicite el Blueprint. No pegues este archivo en un chat.
No copies el `.env` completo: incluye configuraciones locales que no corresponden
al despliegue, como `PUBLIC_BASE_URL` con una IP de tu red.

## 4. Publicar en Render Free

1. Entra en https://dashboard.render.com e inicia sesión. Conecta GitHub.
2. Elige **New → Blueprint** y el repositorio `jaarriaga/mi_app`, rama `main`.
3. Render debe leer `render.yaml` en la raíz. No selecciones `backend` como raíz:
   el Dockerfile necesita también Flutter para compilar la Web.
4. Comprueba antes de aplicar: **plan Free, una instancia, sin disco**. La base
   externa debe seguir en Neon **Free**. No contratar un plan de pago.
5. Completa las siete variables privadas anteriores. `MAIL_TRANSPORT=apps_script`
   y `APP_STORAGE=postgres` ya están definidos en la plantilla.
6. Crea el Blueprint. Render compilará Flutter y Node usando el Dockerfile.
7. Cuando aparezca **Live**, abre el enlace HTTPS del servicio y prueba
   `/health`, login con código, catálogo, carrito e historiales.

No definir `PUBLIC_BASE_URL` con localhost o una IP privada. Render proporciona
`RENDER_EXTERNAL_URL`, que Node utiliza automáticamente. El frontend release utiliza
ese mismo origen. Para un frontend externo, configurar solo su origen exacto en
`CORS_ORIGINS`; no usar `*`.

Los despliegues automáticos están desactivados. Para actualizar tras un push,
utiliza **Manual Deploy → Deploy latest commit**. No hace falta recompilar una APK.

El plan Free se suspende por inactividad y puede tardar en despertar. Sus archivos
locales son temporales: solo se usan para cachés, no para pagos, usuarios o pedidos.
No ofrece la disponibilidad de un sistema de pagos en producción. Se mantiene
PayPal Sandbox y Gestopago simulado; el actualizador remoto sigue desactivado.

Fuentes: [Blueprints](https://render.com/docs/infrastructure-as-code),
[Free](https://render.com/docs/free), [despliegues](https://render.com/docs/deploys),
[Neon Free](https://neon.com/pricing).

## Verificaciones y mantenimiento

```powershell
# Desde backend. No llama proveedores ni correo real:
npm.cmd test
# Conexión Neon: únicamente SELECT 1 en una transacción de solo lectura:
npm.cmd run db:check
# Flujo real PostgreSQL en esquemas temporales, con pagos/correo sintéticos:
npm.cmd run db:integration
# Estado del catálogo almacenado, sin getProductList:
npm.cmd run catalog:status
# Plan de importación; no copia datos:
npm.cmd run db:import
```

La copia existente ya está realizada. No repetirla para actualizar Neon con datos
locales: el importador rechaza sobrescribir información nueva. Para una instalación
nueva y tras revisar el plan y detener el backend local, el comando explícito es
`npm run db:import -- --apply --source-stopped`. Conserva IDs y asociaciones en una
transacción, rechaza esquemas ajenos y nunca altera los archivos fuente.

El catálogo mantiene la fecha original. Actualizar en Flutter solo sincroniza desde
el backend; no autentica ni consulta getProductList. El proceso separado `catalog:worker`
solo actúa si se habilita expresamente. En PostgreSQL reserva bajo un bloqueo de base,
respeta 24 horas y día local, y no reintenta automáticamente los errores.

Pruebas Flutter desde la raíz: `flutter analyze`, `flutter test` y
`flutter build web --no-web-resources-cdn`. Las pruebas de Chrome están en
`test/web_app_test.dart`. El SDK Windows 3.47.3 necesita aquí la corrección local de
ruta de assets del servidor de tests; el helper existente evita tocar el SDK:
`node scripts/test_web_windows.mjs "C:\src\flutter_windows_3.47.3-stable\flutter"`.

Pendientes externos: autorización del Apps Script, prueba de entrega real de correo,
primer build Docker/Linux en Render y comprobación del enlace público. No se han
capturado pagos reales, enviado transacciones Gestopago ni habilitado su actualizador.
