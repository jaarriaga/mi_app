# La misma aplicación en Android y Web

## Causas encontradas

El flujo original validaba contraseña y usuario contra SQFlite del dispositivo.
Ese plugin no ofrece una base Android dentro del navegador. Si el backend fallaba,
el login intentaba enviar correo directamente con Mailer/SMTP, que requiere sockets
no disponibles en Web. Además, el backend no contestaba preflight CORS, y la URL
por defecto `10.0.2.2` solo corresponde al emulador Android. Los formularios no
tenían un ancho máximo y algunos `Column` no podían desplazarse con poco alto.

## Cambios de arquitectura

Se conservan las pantallas y la fachada SQLHelper. Web usa por defecto
`USE_BACKEND_STORAGE=true`; Android conserva su almacenamiento actual. Android
puede optar por el almacenamiento compartido con el mismo define. No hay una segunda
app ni una segunda implementación del carrito en Flutter.

- **Node** gestiona usuarios compartidos, hashes scrypt con sal aleatoria, roles,
  productos, carrito, pedidos físicos e historial. La contraseña nunca se devuelve.
- Se añade `commerce.sqlite` al directorio privado de datos, con una migración inicial
  transaccional `001_commerce.sql`. Las bases `digital.sqlite`, catálogo y Android
  conservan sus esquemas y datos. No se migraron datos instalados durante el desarrollo.
- Los seis productos iniciales se insertan sin sobrescribir productos, precios o stock
  existentes. El catálogo de 901 servicios se entrega como semilla sanitizada, con su
  fecha original: no se simula una actualización ni se llama a getProductList.
  También se incluyen los 35 PNG válidos de logos que ya estaban guardados, conservando
  su fecha. No contienen archivos de cuenta ni tokens; los restantes usan el respaldo
  visual existente cuando no está disponible el proveedor.
- El navegador guarda la sesión solo en memoria y una caché temporal del catálogo/logos.
  No guarda contraseñas, SMTP, llaves Gestopago ni una copia de los pedidos como autoridad.
- `SQLHelper` conserva los métodos usados por las pantallas; las ramas compartidas
  llaman a operaciones permitidas del backend. No existe un endpoint de SQL arbitrario.
- Android sigue usando sus datos locales por defecto. No se copiaron automáticamente
  sus usuarios, stock ni pedidos al servidor. Para compartir los datos con Android,
  activar `USE_BACKEND_STORAGE=true` y usar una cuenta del servidor; una importación
  histórica requiere exportación y revisión previa de conflictos, sin sobrescribir.

## Autenticación y correo

1. `/app/auth/login` verifica contraseña en Node antes de enviar el código.
2. Se reutiliza `/auth/verify-code`: seis dígitos, cinco minutos, un solo uso y cinco
   intentos válidos de formato. No se concede sesión antes de verificar el código.
3. La sesión del login con contraseña incluye un permiso interno `app:access`. Los
   tokens antiguos de solo correo no pueden utilizar los endpoints de usuarios/tienda.
4. Roles, propietario y versión de credenciales se comprueban en SQLite en cada operación.
   Cambios de contraseña/correo/rol invalidan sesiones previas. La identidad permanece
   estable al cambiar correo, conservando la propiedad del historial digital.
5. Recuperación: código por correo y nueva contraseña después de verificarlo. Web
   no envía ni guarda una contraseña temporal antes de validar el correo.
6. La compra física web confirma identidad con contraseña y otro código por correo;
   no se omite la confirmación porque `local_auth` no esté disponible en el navegador.

En Web todo el correo sale de Node. SMTP y las claves de correo HTTPS se configuran
solo en `backend/.env` o secretos de Render. En desarrollo Node puede reutilizar la
configuración local existente, leyéndola **en el servidor**, sin enviarla al navegador.
El APK Android anterior conserva su comportamiento; el modo compartido también usa
Node para login, recuperación y comprobantes, sin SMTP del cliente.

La captura PayPal sigue comprobándose realmente en Sandbox. Los pedidos Web requieren
una captura guardada por el backend, vinculada a cuenta, importe y firma del carrito.
Stock, detalle, unicidad de orden/captura y vaciado del carrito se guardan en una
transacción. No basta con enviar un captureId desde el navegador. Los comprobantes
de pedidos físicos se envían desde Node y no se reintentan automáticamente si su envío
quedó incierto. No se modificó el contrato ni los mecanismos de idempotencia de Gestopago.

## Ejecución local

Terminal 1 (detener primero la instancia anterior con Ctrl+C):

```powershell
cd "C:\Users\EL BETO\mi_app\backend"
npm start
```

Terminal 2:

```powershell
cd "C:\Users\EL BETO\mi_app"
flutter run -d chrome --web-port=5173 --dart-define=APP_BACKEND_URL=http://localhost:3000
```

Si PowerShell no reconoce `flutter`, usa la ruta del SDK instalado en este equipo:

```powershell
& "C:\src\flutter_windows_3.47.3-stable\flutter\bin\flutter.bat" run -d chrome --web-port=5173 --dart-define=APP_BACKEND_URL=http://localhost:3000
```

**No utilizar `--dart-define-from-file=app_config.local.json` para Web.** Ese archivo
contiene secretos para el flujo Android antiguo. Web no los necesita.

Entrar en el navegador, registrar una cuenta y completar contraseña + código del
correo. En desarrollo el administrador inicial se crea en la base nueva a partir
de `APP_ADMIN_EMAIL`/`APP_ADMIN_PASSWORD`; si no están definidos, Node reutiliza el
administrador local existente de `app_config.local.json`. En producción no existe ese
fallback: configurar ambos secretos en el servidor. No se cambia la contraseña de
un administrador que ya exista en `commerce.sqlite`.

Si aparece un error de correo, comprobar la terminal de Node y las variables SMTP
del servidor. Si aparece un error de conexión, comprobar que `/health` responde en
`http://localhost:3000` y que no hay otra instancia antigua ocupando el puerto.
Para un frontend externo, añadir su origen exacto a `CORS_ORIGINS`, separado por
comas; nunca usar `*` para resolver un problema de permisos. En desarrollo se permiten
orígenes localhost/127.0.0.1; en producción solo los configurados y el propio backend.

Android permanece compatible:

```powershell
# Flujo local existente (solo uso privado de desarrollo):
flutter run --dart-define-from-file=app_config.local.json
# Modo compartido opcional, sin secretos en el frontend:
flutter run --dart-define=USE_BACKEND_STORAGE=true --dart-define=APP_BACKEND_URL=http://10.0.2.2:3000
```

## Responsive y compatibilidad

Las pantallas existentes tienen un contenedor de ancho máximo. Login y recuperación
son desplazables y limitan el formulario a aproximadamente 520 px; los formularios
de perfil/registro se limitan a 600 px y las listas a 1200 px. Los menús pasan a
mosaicos en escritorio; Servicios conserva tres columnas en móvil y cuatro/seis
cuando hay espacio. Las imágenes externas pueden utilizar elementos HTML si el
servidor de imágenes no permite CORS. Se conserva el estilo Material y el tema.

La ubicación web requiere permiso del navegador y HTTPS (localhost permite desarrollo).
El geocodificador nativo no se invoca en Web; se mantienen las coordenadas y el mapa.
Los popups de PayPal se abren mediante una acción del usuario; volver a la app y
verificar el pago continúa siendo necesario. No se confirma una compra al visitar
un redirect.

## Compilar y comprobar

```powershell
flutter analyze
flutter test
flutter build web --no-web-resources-cdn
cd backend
npm test
```

La compilación web usa el mismo origen que la página HTTPS publicada por defecto.
Se puede servir localmente `build/web` con Node, abriendo `http://localhost:3000`,
después de reiniciar el backend. Este modo permite comprobar el build de entrega
sin publicar. Un backend distinto requiere `--dart-define=APP_BACKEND_URL=https://...`.
La versión publicada rechaza una URL HTTP o local en una página HTTPS.

Las pruebas de navegador están en `test/web_app_test.dart` y usan HTTP/OTP falsos:

```powershell
flutter test test/web_app_test.dart --platform chrome
```

Flutter 3.47.3 tiene aquí un problema del servidor de tests en Windows: transforma
`canvaskit/...` en separadores Windows antes de comparar un prefijo con `/`, devolviendo
404 para sus propios JS/WASM. `scripts/test_web_windows.mjs` reproduce la prueba con
una copia temporal de flutter_tools y corrige únicamente esa comparación de ruta:

```powershell
node scripts/test_web_windows.mjs "C:\src\flutter_windows_3.47.3-stable\flutter"
```

No modifica el SDK instalado ni desactiva TLS, CORS o autenticación. No es un cambio
necesario para Render/Linux ni se copia al despliegue. Las pruebas no realizan correos,
sendTx/confirmTx/getProductList ni capturas PayPal reales.

Resultados de esta entrega (2 de diciembre de 2026):

- `flutter analyze --no-pub`: sin incidencias.
- `flutter test --no-pub`: 67 aprobadas; las dos pruebas exclusivas de Chrome se omiten aquí.
- Pruebas en Chrome con la copia temporal del SDK: dos aprobadas, acceso de usuario y
  administrador mediante contraseña y OTP; servidor y correo sustituidos por dobles de prueba.
- Backend: 158 aprobadas, con bloqueo de red hacia los proveedores y bases temporales.
- `flutter build web --no-pub --no-wasm-dry-run --no-web-resources-cdn`: correcto,
  resultado en `build/web`. No se encontraron archivos privados ni valores secretos
  de la configuración local en el JavaScript compilado.
- Pendiente: envío SMTP real, compra manual Sandbox autorizada, prueba en Android físico
  y construcción de la imagen Docker/Render. Docker no está instalado en este equipo.
  El despliegue y el enlace público todavía no se han creado.

## Render y GitHub: preparado, todavía no publicado

### Modalidad gratuita solicitada

La configuración `render.yaml` actual sigue siendo **Starter de pago con disco**.
No aplicarla para una publicación gratuita. Cambiar únicamente `plan` a `free`
no conserva usuarios ni pedidos: Render pierde las escrituras locales al reiniciar.

Para una publicación gratuita persistente se propone Render Free para Node/Web y
una base externa gratuita, por ejemplo Neon Free (PostgreSQL). Esto requiere una
adaptación real del backend: el código actual usa SQLite síncrono, no consume
`DATABASE_URL` para las compras y no puede migrarse a PostgreSQL solo añadiendo esa variable.

Se preparó `npm run db:check` en `backend`: lee `DATABASE_URL` desde `backend/.env`,
valida el host Neon y el certificado TLS, y ejecuta exclusivamente `SELECT 1` dentro
de una transacción de solo lectura. No inicia el servidor, no crea tablas ni migra
los usuarios o pedidos. Sus errores no imprimen la cadena ni la contraseña.
Una respuesta `{"ok":true,"provider":"neon","readOnly":true}` comprueba únicamente
la conexión; todavía no significa que la aplicación guarde las compras en Neon.

Antes de preparar el Blueprint gratuito deben resolverse todos estos almacenes:

- `commerce.sqlite`: usuarios, recuperación, carrito, productos, pedidos y comprobantes.
- `digital.sqlite`: capturas, órdenes digitales, intentos/eventos y tareas con idempotencia.
- `gestopago-catalog.sqlite`: catálogo e intentos de actualización; no perder el control diario.
- `login-sessions.json` y `orders.json`: sesiones y comprobación de PayPal físico.
- Metadatos privados de tokens si posteriormente se autoriza Gestopago remoto.

La migración debe conservar las bases locales, probarse con copias temporales y
mantener los límites e identificadores de pago. No usar copias periódicas del archivo
SQLite como sustituto de persistencia transaccional antes de capturar un pago.

El SMTP de Gmail tampoco funcionará en los puertos bloqueados de Render Free.
El backend ya admite correo HTTPS con `MAIL_TRANSPORT=resend`, `RESEND_API_KEY` y
`MAIL_FROM`; se necesita una cuenta y remitente autorizados. El dominio de pruebas
de un proveedor no permite asumir que podrán entrar todos los usuarios del profesor.
Si no se cuenta con un dominio autorizado, elegir y comprobar un transporte compatible
antes de desplegar. No quitar el segundo factor ni publicar códigos como solución.

Primeros pasos externos: conectar la cuenta de Render y crear un proyecto **Free**
en la base elegida. Guardar las credenciales solamente en archivos privados del
servidor o secretos del despliegue, nunca en mensajes, Flutter ni GitHub. Todavía no
se ha implementado la adaptación PostgreSQL ni creado un servicio gratuito.

Fuentes: [Render Free](https://render.com/docs/free),
[Neon Free](https://neon.com/pricing), [correo HTTPS](https://resend.com/docs/api-reference/emails/send-email).

`Dockerfile` compila Flutter Web sin secretos y Node sirve el build y la API bajo
el mismo origen HTTPS. `.dockerignore` excluye configuraciones locales, bases, claves,
APK y dependencias. `render.yaml` prepara **una instancia Starter con disco persistente**;
no se ejecutó Docker ni se crearon recursos o cobros.

No utilizar Render Free para conservar SQLite: su sistema de archivos es efímero y
no admite discos persistentes. Además bloquea SMTP 25/465/587. Fuentes oficiales:
[servicios gratuitos](https://render.com/docs/free),
[discos persistentes](https://render.com/docs/disks),
[SMTP en Render](https://render.com/articles/can-i-send-email-over-smtp-from-render).

Pasos pendientes de autorización/configuración:

1. Revisar los cambios, ejecutar pruebas y subir **solo código y la semilla pública
   sanitizada** a un repositorio GitHub. No subir `.env`, configuraciones privadas,
   bases, tokens, APK ni llaves. No se hizo commit, push ni publicación en esta entrega.
2. Revisar el plan y coste de Starter/disco, conectar Render al repositorio y crear
   el servicio Docker del Blueprint, con una sola instancia y `/var/data` persistente.
3. Configurar los secretos `APP_ADMIN_EMAIL`, `APP_ADMIN_PASSWORD`, `SMTP_USERNAME`,
   `SMTP_PASSWORD`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`. Mantener la URL PayPal
   Sandbox. No copiar estos valores al frontend ni al archivo render.yaml.
4. Render proporciona `RENDER_EXTERNAL_URL`; el backend la usa como URL pública
   si `PUBLIC_BASE_URL` no está definido. Si se define este último, debe ser HTTPS
   público. Para otro frontend, configurar su origen exacto en `CORS_ORIGINS`.
5. Mantener `GESTOPAGO_TX_MODE=simulated`, formularios locales habilitados y actualizador
   de catálogo desactivado. No habilitar DEMO remoto sin una autorización independiente.
6. La semilla inicial conserva los 901 productos y su fecha; no contiene compras.
   Si necesitas los pedidos/usuarios anteriores, revisar una importación privada
   al disco persistente con respaldo y sin sobrescribir datos. No basta con copiar
   SQLite de Android sobre `commerce.sqlite`: tienen esquemas distintos.
7. Abrir el enlace HTTPS, registrar un usuario real de prueba, verificar el correo,
   probar navegación/carrito y, solo si lo autorizas, una compra PayPal Sandbox.

Alternativa de correo: `MAIL_TRANSPORT=resend`, `RESEND_API_KEY` y `MAIL_FROM` solo en
Node. Requiere una cuenta y un remitente/dominio autorizados por el proveedor; no
se inventó una clave ni se realizó un envío. Se usa su API HTTPS documentada:
[API oficial](https://resend.com/docs/api-reference/emails/send-email).
Cambiar el transporte de correo no hace persistente SQLite en Render Free; para
un despliegue gratuito duradero haría falta migrar a un almacén externo persistente.

## Archivos principales

- `lib/sqlhelper.dart`: ramas compartidas, conservando el SQL Android.
- `lib/services/backend_config.dart`, `app_backend.dart`, `browser_catalog_repository.dart`.
- `lib/services/gestopago_service.dart`, `paypal_service.dart` y pantallas de login,
  verificación, recuperación, perfil, compra y menús.
- `lib/widgets/responsive_body.dart`, `server_purchase_confirmation.dart` y adaptación
  de anchos en las pantallas existentes.
- `backend/src/services/commerce.js`, `app_mail.js`, `data_path.js`, `login_session.js`,
  `login_mail.js`; rutas `commerce.js`, `browser_security.js`; `backend/server.js`.
- Migración `backend/src/db/migrations/001_commerce.sql`, semillas de productos y
  catálogo; selección de disco para bases, sesiones, logos y metadatos de token.
- `backend/commerce.test.js`, `test/web_app_test.dart`, `test/responsive_test.dart`,
  `scripts/test_web_windows.mjs`, `Dockerfile`, `.dockerignore`, `render.yaml` y plantillas.
