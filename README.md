# mi_app

La integración de PayPal Sandbox, configuración del backend y pruebas están documentadas en [backend/README.md](backend/README.md).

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

Git excluye archivos de entorno, configuración local, claves, certificados, bases de datos, registros de pagos, dependencias y compilaciones. Las plantillas `app_config.example.json` y `backend/.env.example` contienen solo ejemplos y sí se versionan.

Los valores `--dart-define` quedan incorporados en la aplicación compilada; este cambio mantiene las credenciales fuera de Git. Para distribuir la app, el envío de correo y la administración de usuarios deben usar un servidor que guarde esos secretos.

A new Flutter project.

## Getting Started

This project is a starting point for a Flutter application.

A few resources to get you started if this is your first Flutter project:

- [Learn Flutter](https://docs.flutter.dev/get-started/learn-flutter)
- [Write your first Flutter app](https://docs.flutter.dev/get-started/codelab)
- [Flutter learning resources](https://docs.flutter.dev/reference/learning-resources)

For help getting started with Flutter development, view the
[online documentation](https://docs.flutter.dev/), which offers tutorials,
samples, guidance on mobile development, and a full API reference.
