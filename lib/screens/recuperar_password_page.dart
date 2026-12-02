import '../widgets/responsive_body.dart';

import 'dart:math';

import 'package:flutter/material.dart';

import '../mail_helper.dart';
import '../sqlhelper.dart';
import '../services/app_backend.dart';

class RecuperarPasswordPage extends StatefulWidget {
  const RecuperarPasswordPage({super.key});

  @override
  State<RecuperarPasswordPage> createState() => _RecuperarPasswordPageState();
}

class _RecuperarPasswordPageState extends State<RecuperarPasswordPage> {
  final TextEditingController correoController = TextEditingController();

  bool cargando = false;
  final _codigo = TextEditingController(), _password = TextEditingController();
  String? _recovery;
  Future<void> _recuperarServidor() async {
    setState(() => cargando = true);
    try {
      if (_recovery == null) {
        final result = await AppBackend.request(
          'auth/recovery',
          public: true,
          body: {'correo': correoController.text.trim()},
        );
        if (mounted) setState(() => _recovery = result['recoveryId'] as String);
        if (mounted) {
          mostrarMensaje(
            'Si la cuenta existe, recibirás un código por correo.',
          );
        }
      } else {
        await AppBackend.request(
          'auth/reset',
          public: true,
          body: {
            'recoveryId': _recovery,
            'code': _codigo.text.trim(),
            'password': _password.text,
          },
        );
        if (mounted) {
          mostrarMensaje(
            'Contraseña actualizada. Inicia sesión y verifica tu correo.',
          );
          Navigator.pop(context);
        }
      }
    } catch (e) {
      if (mounted) mostrarMensaje(e.toString());
    } finally {
      if (mounted) setState(() => cargando = false);
    }
  }

  // =========================================================
  // GENERAR CONTRASEÑA TEMPORAL
  // =========================================================

  String generarPasswordTemporal() {
    const caracteres =
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
        'abcdefghijklmnopqrstuvwxyz'
        '0123456789';

    final random = Random.secure();

    return List.generate(
      10,
      (index) => caracteres[random.nextInt(caracteres.length)],
    ).join();
  }

  // =========================================================
  // RECUPERAR CONTRASEÑA
  // =========================================================

  Future<void> recuperarPassword() async {
    if (SQLHelper.usaBackend) return _recuperarServidor();
    final correo = correoController.text.trim();

    if (correo.isEmpty) {
      mostrarMensaje('Ingresa tu correo electrónico.');

      return;
    }

    if (!correo.contains('@') || !correo.contains('.')) {
      mostrarMensaje('Ingresa un correo electrónico válido.');

      return;
    }

    setState(() {
      cargando = true;
    });

    try {
      // 1. Buscar usuario
      final usuario = await SQLHelper.obtenerUsuarioPorCorreo(correo);

      if (usuario == null) {
        if (!mounted) return;

        setState(() {
          cargando = false;
        });

        mostrarMensaje('No existe un usuario registrado con ese correo.');

        return;
      }

      // 2. Generar contraseña temporal
      final passwordTemporal = generarPasswordTemporal();

      // 3. Enviar correo
      await MailHelper.enviarRecuperacionPassword(correo, passwordTemporal);

      // 4. Actualizar contraseña
      await SQLHelper.actualizarPasswordPorCorreo(
        correo: correo,
        nuevaPassword: passwordTemporal,
      );

      if (!mounted) return;

      setState(() {
        cargando = false;
      });

      await mostrarExito();

      if (!mounted) return;

      Navigator.pop(context);
    } catch (e) {
      if (!mounted) return;

      setState(() {
        cargando = false;
      });

      mostrarMensaje('No fue posible enviar el correo.\n\n$e');
    }
  }

  // =========================================================
  // MOSTRAR ERROR
  // =========================================================

  void mostrarMensaje(String mensaje) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(mensaje)));
  }

  // =========================================================
  // MOSTRAR ÉXITO
  // =========================================================

  Future<void> mostrarExito() async {
    await showDialog(
      context: context,
      builder: (context) {
        return AlertDialog(
          title: const Text('Correo enviado'),
          content: const Text(
            'Se envió una contraseña temporal '
            'a tu correo electrónico.\n\n'
            'Utilízala para iniciar sesión.',
          ),
          actions: [
            TextButton(
              onPressed: () {
                Navigator.pop(context);
              },
              child: const Text('Aceptar'),
            ),
          ],
        );
      },
    );
  }

  @override
  void dispose() {
    correoController.dispose();
    _codigo.dispose();
    _password.dispose();

    super.dispose();
  }

  // =========================================================
  // INTERFAZ
  // =========================================================

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Recuperar contraseña')),
      body: ResponsiveForm(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            children: [
              const SizedBox(height: 30),

              const Icon(Icons.lock_reset, size: 80),

              const SizedBox(height: 20),

              const Text(
                'Ingresa el correo electrónico '
                'con el que registraste tu cuenta.',
                textAlign: TextAlign.center,
              ),

              const SizedBox(height: 30),

              TextField(
                controller: correoController,
                keyboardType: TextInputType.emailAddress,
                decoration: const InputDecoration(
                  labelText: 'Correo electrónico',
                  border: OutlineInputBorder(),
                  prefixIcon: Icon(Icons.email),
                ),
              ),

              const SizedBox(height: 20),

              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  onPressed: cargando ? null : recuperarPassword,
                  child: cargando
                      ? const SizedBox(
                          width: 25,
                          height: 25,
                          child: CircularProgressIndicator(),
                        )
                      : Text(
                          SQLHelper.usaBackend
                              ? (_recovery == null
                                    ? 'Enviar código'
                                    : 'Cambiar contraseña')
                              : 'Enviar contraseña temporal',
                        ),
                ),
              ),
              if (SQLHelper.usaBackend && _recovery != null) ...[
                TextField(
                  controller: _codigo,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Código de verificación',
                  ),
                ),
                TextField(
                  controller: _password,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'Nueva contraseña',
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
