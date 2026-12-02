# mi_app

## Flutter Web

La misma aplicación usa autenticación de contraseña + código por correo y una base
compartida en Node para Web. Android conserva su base por defecto. Ver
[ejecución, pruebas y preparación para Render](backend/WEB_RENDER.md).

```powershell
# Terminal 1: backend
cd backend
npm start
# Terminal 2: desde la raíz
flutter run -d chrome --web-port=5173 --dart-define=APP_BACKEND_URL=http://localhost:3000
```

No uses `app_config.local.json` al compilar Web: contiene secretos del flujo
Android anterior. Render todavía no se ha publicado; el Blueprint requiere revisar
el plan con disco persistente y configurar los secretos solo en el servidor.

La integración de PayPal Sandbox, configuración del backend y pruebas están documentadas en [backend/README.md](backend/README.md).

El módulo de consulta de **Servicios GestoPago/PuntoRed**, acceso privado, sincronización y migración SQLite está documentado en [backend/SERVICIOS.md](backend/SERVICIOS.md).

## Configuración local de Flutter

El correo y las credenciales del administrador inicial se configuran fuera del código:

```powershell
Copy-Item app_config.example.json app_config.local.json
# Completa app_config.local.json con tus datos locales.
flutter pub get
flutter run --dart-define-from-file=app_config.local.json
```

`app_config.local.json` está ignorado por Git. En este equipo ya contiene la configuración anterior; no lo sobrescribas. La configuración local de VS Code permite ejecutar con estos argumentos mediante F5. Si cambias las variables, detén y vuelve a ejecutar la app con el comando anterior.

`SMTP_USERNAME` y `SMTP_PASSWORD` se usan para enviar correos. `INITIAL_ADMIN_EMAIL` e `INITIAL_ADMIN_PASSWORD` solo crean el administrador en una base nueva; no modifican los usuarios ni contraseñas de una base existente. `PAYPAL_BACKEND_URL` indica la URL del backend accesible desde el dispositivo. No incluyas credenciales PayPal en este archivo: se configuran exclusivamente en `backend/.env`.

El acceso a Servicios se obtiene automáticamente al verificar el correo de inicio de sesión, sin códigos personales adicionales. El backend envía y valida ese mismo código; en desarrollo reutiliza el SMTP de `app_config.local.json` si no se ha configurado `SMTP_USERNAME` y `SMTP_PASSWORD` en `backend/.env`. Consulta [el flujo y configuración de Servicios](backend/SERVICIOS.md).

Git excluye archivos de entorno, configuración local, claves, certificados, bases de datos, registros de pagos, dependencias y compilaciones. Las plantillas `app_config.example.json` y `backend/.env.example` contienen solo ejemplos y sí se versionan.

Los valores `--dart-define` quedan incorporados en la aplicación compilada; este cambio mantiene las credenciales fuera de Git. Para distribuir la app, el envío de correo y la administración de usuarios deben usar un servidor que guarde esos secretos.

A new Flutter project.

La implementación controlada de compras digitales con PayPal Sandbox y GestoPago simulado
se documenta en [backend/COMPRAS_DIGITALES.md](backend/COMPRAS_DIGITALES.md).
El modo remoto autorizado y restringido al caso DEMO se configura siguiendo
[backend/GESTOPAGO_DEMO.md](backend/GESTOPAGO_DEMO.md), incluyendo respaldo y revisión de la migración.

## Getting Started

This project is a starting point for a Flutter application.

A few resources to get you started if this is your first Flutter project:

- [Learn Flutter](https://docs.flutter.dev/get-started/learn-flutter)
- [Write your first Flutter app](https://docs.flutter.dev/get-started/codelab)
- [Flutter learning resources](https://docs.flutter.dev/reference/learning-resources)

For help getting started with Flutter development, view the
[online documentation](https://docs.flutter.dev/), which offers tutorials,
samples, guidance on mobile development, and a full API reference.
