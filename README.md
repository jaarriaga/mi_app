# mi_app

Aplicación Flutter para Android y Web con un backend Node.js/Express. Incluye productos, carrito, pedidos, verificación por correo, PayPal Sandbox y compras digitales de Gestopago.

## Publicación gratuita

El despliegue preparado utiliza **Render Free + Neon PostgreSQL**. El correo puede enviarse por HTTPS mediante un Apps Script autorizado por el propietario de una cuenta Gmail. Las credenciales permanecen en el backend.

Consulta [la guía de configuración y publicación](backend/WEB_RENDER.md) para autorizar el correo, configurar las variables privadas y crear el Blueprint. Render todavía no está publicado. La plantilla utiliza una instancia gratuita, sin disco y con despliegues automáticos desactivados.

## Ejecutar localmente

```powershell
# Terminal 1, desde la raíz:
cd backend
npm.cmd ci
npm.cmd start
```

```powershell
# Terminal 2, desde la raíz:
flutter pub get
flutter run -d chrome --web-port=5173 --dart-define=APP_BACKEND_URL=http://localhost:3000
```

Web utiliza los usuarios y pedidos del backend. Android conserva SQFlite por defecto. El backend admite `APP_STORAGE=sqlite` o `APP_STORAGE=postgres`; la selección debe ser explícita y tener una base preparada. Los datos originales no se borran al importar a Neon. Las sesiones anteriores no se importan.

No compiles Web con `app_config.local.json`: puede contener configuración privada del flujo Android anterior. Ninguna contraseña ni credencial debe incorporarse en los argumentos `--dart-define` de una aplicación publicada.

## Verificaciones

```powershell
# Desde backend; proveedores externos bloqueados:
npm.cmd test
# Solo lectura de conexión Neon:
npm.cmd run db:check
# PostgreSQL temporal con correo y pagos ficticios:
npm.cmd run db:integration
```

Desde la raíz: `flutter analyze`, `flutter test` y `flutter build web --no-web-resources-cdn`.

## Documentación

- [PayPal y backend](backend/README.md).
- [Catálogo y servicios](backend/SERVICIOS.md).
- [Compras digitales](backend/COMPRAS_DIGITALES.md).
- [Perfil restringido Gestopago DEMO](backend/GESTOPAGO_DEMO.md).
- [Web, Neon, correo y Render](backend/WEB_RENDER.md).

El despliegue conserva PayPal Sandbox, Gestopago en modo simulado y el actualizador remoto del catálogo desactivado. No habilitar operaciones remotas sin revisar la configuración y autorización correspondientes.

Git y Docker excluyen los archivos `.env`, la configuración privada, las bases de datos locales, los registros de pagos, las claves y las compilaciones. Las plantillas de configuración contienen únicamente nombres y ejemplos.
