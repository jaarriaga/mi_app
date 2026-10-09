import 'package:flutter/material.dart';

import '../mail_helper.dart';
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
      final usuario = await SQLHelper.iniciarSesion(correo: correo, password: password);

      if (!mounted) return;

      // Si no se encuentra el usuario
      if (usuario == null) {
        mostrarMensaje('Correo o contraseña incorrectos');
        return;
      }

      final usuarioId = usuario['id'] as int;
      final destino = usuario['correo'] as String;
      final codigo = await SQLHelper.crearCodigoInicioSesion(usuarioId);
      try {
        await MailHelper.enviarCodigoInicioSesion(destino, codigo);
      } catch (_) {
        await SQLHelper.borrarCodigoInicioSesion(usuarioId);
        if (mounted) mostrarMensaje('No se pudo enviar el código. Intenta de nuevo.');
        return;
      }
      if (!mounted) return;
      Navigator.push(
        context,
        MaterialPageRoute(
          builder: (context) => VerificarCodigoPage(usuarioId: usuarioId, correo: destino),
        ),
      );
    } catch (e) {
      if (!mounted) return;

      mostrarMensaje('Error al iniciar sesión');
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
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mensaje)));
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
    return Scaffold(
      appBar: AppBar(title: const Text('Iniciar sesión')),
      body: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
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
                  icon: Icon(ocultarPassword ? Icons.visibility : Icons.visibility_off),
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
                  Navigator.push(context, MaterialPageRoute(builder: (context) => const RecuperarPasswordPage()));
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
                    ? const SizedBox(width: 25, height: 25, child: CircularProgressIndicator())
                    : const Text('Iniciar sesión'),
              ),
            ),

            const SizedBox(height: 10),

            // =================================================
            // REGISTRARSE
            // =================================================
            TextButton(
              onPressed: () {
                Navigator.push(context, MaterialPageRoute(builder: (context) => const RegistroPage()));
              },
              child: const Text('Registrarse'),
            ),
          ],
        ),
      ),
    );
  }
}
