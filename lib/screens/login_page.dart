import '../widgets/responsive_body.dart';
import '../services/app_backend.dart';

import 'package:flutter/material.dart';

import '../mail_helper.dart';
import '../services/gestopago_service.dart';
import '../sqlhelper.dart';
import 'recuperar_password_page.dart';
import 'registro_page.dart';
import 'verificar_codigo_page.dart';

class LoginPage extends StatefulWidget {
  const LoginPage({super.key});

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final correoController = TextEditingController();
  final passwordController = TextEditingController();

  bool cargando = false;
  bool ocultarPassword = true;

  // =========================================================
  // INICIAR SESIÓN
  // =========================================================
  Future<void> iniciarSesion() async {
    final correo = correoController.text.trim();
    final password = passwordController.text.trim();

    // Validar campos vacíos
    if (correo.isEmpty || password.isEmpty) {
      mostrarMensaje('Completa correo y contraseña');
      return;
    }

    setState(() {
      cargando = true;
    });

    try {
      final usuario = await SQLHelper.iniciarSesion(
        correo: correo,
        password: password,
      );

      if (!mounted) return;

      // Si no se encuentra el usuario
      if (usuario == null) {
        mostrarMensaje('Correo o contraseña incorrectos');
        return;
      }

      final usuarioId = usuario['id'] as int;
      final destino = usuario['correo'] as String;
      String? challengeId;
      if (SQLHelper.usaBackend) challengeId = usuario['challengeId'] as String;
      final services = GestopagoService();
      try {
        challengeId ??= await services.solicitarCodigoInicioSesion(
          usuarioId,
          destino,
        );
      } on GestopagoException catch (error) {
        if (SQLHelper.usaBackend || error.code != 'NETWORK_ERROR') {
          if (mounted) mostrarMensaje(error.mensaje);
          return;
        }
        // Conservar el login local si el backend no está disponible.
        // En ese caso Servicios permite consultar solo el catálogo guardado.
        final codigo = await SQLHelper.crearCodigoInicioSesion(usuarioId);
        try {
          await MailHelper.enviarCodigoInicioSesion(destino, codigo);
        } catch (_) {
          await SQLHelper.borrarCodigoInicioSesion(usuarioId);
          if (mounted) {
            mostrarMensaje('No se pudo enviar el código. Intenta de nuevo.');
          }
          return;
        }
      } finally {
        services.dispose();
      }
      if (!mounted) return;
      Navigator.push(
        context,
        MaterialPageRoute(
          builder: (context) => VerificarCodigoPage(
            usuarioId: usuarioId,
            correo: destino,
            challengeId: challengeId,
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;

      mostrarMensaje(
        e is AppBackendException ? e.toString() : 'Error al iniciar sesión',
      );
    } finally {
      if (mounted) {
        setState(() {
          cargando = false;
        });
      }
    }
  }

  // =========================================================
  // MOSTRAR MENSAJES
  // =========================================================
  void mostrarMensaje(String mensaje) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(mensaje)));
  }

  // =========================================================
  // LIBERAR CONTROLADORES
  // =========================================================
  @override
  void dispose() {
    correoController.dispose();
    passwordController.dispose();

    super.dispose();
  }

  // =========================================================
  // INTERFAZ
  // =========================================================
  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final escritorio = constraints.maxWidth >= 900;
        return Scaffold(
          appBar: escritorio
              ? null
              : AppBar(title: const Text('Iniciar sesión')),
          body: ResponsiveForm(
            child: Container(
              margin: escritorio
                  ? const EdgeInsets.symmetric(vertical: 24)
                  : null,
              padding: EdgeInsets.all(escritorio ? 32 : 20),
              decoration: escritorio
                  ? BoxDecoration(
                      color: Theme.of(context).colorScheme.surfaceContainerLow,
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(
                        color: Theme.of(context).colorScheme.outlineVariant,
                      ),
                    )
                  : null,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (escritorio) ...[
                    Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        'Iniciar sesión',
                        key: const ValueKey('login-heading'),
                        style: Theme.of(context).textTheme.headlineSmall,
                      ),
                    ),
                    const SizedBox(height: 28),
                  ],
                  // =================================================
                  // CORREO
                  // =================================================
                  TextField(
                    controller: correoController,
                    keyboardType: TextInputType.emailAddress,
                    decoration: const InputDecoration(
                      labelText: 'Correo',
                      border: OutlineInputBorder(),
                      prefixIcon: Icon(Icons.email),
                    ),
                  ),

                  const SizedBox(height: 15),

                  // =================================================
                  // CONTRASEÑA
                  // =================================================
                  TextField(
                    controller: passwordController,
                    obscureText: ocultarPassword,
                    decoration: InputDecoration(
                      labelText: 'Contraseña',
                      border: const OutlineInputBorder(),
                      prefixIcon: const Icon(Icons.lock),
                      suffixIcon: IconButton(
                        onPressed: () {
                          setState(() {
                            ocultarPassword = !ocultarPassword;
                          });
                        },
                        icon: Icon(
                          ocultarPassword
                              ? Icons.visibility
                              : Icons.visibility_off,
                        ),
                      ),
                    ),
                  ),

                  // =================================================
                  // OLVIDÉ MI CONTRASEÑA
                  // =================================================
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: () {
                        Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (context) => const RecuperarPasswordPage(),
                          ),
                        );
                      },
                      child: const Text('¿Olvidaste tu contraseña?'),
                    ),
                  ),

                  const SizedBox(height: 10),

                  // =================================================
                  // BOTÓN INICIAR SESIÓN
                  // =================================================
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton(
                      onPressed: cargando ? null : iniciarSesion,
                      child: cargando
                          ? const SizedBox(
                              width: 25,
                              height: 25,
                              child: CircularProgressIndicator(),
                            )
                          : const Text('Iniciar sesión'),
                    ),
                  ),

                  const SizedBox(height: 10),

                  // =================================================
                  // REGISTRARSE
                  // =================================================
                  TextButton(
                    onPressed: () {
                      Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (context) => const RegistroPage(),
                        ),
                      );
                    },
                    child: const Text('Registrarse'),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
