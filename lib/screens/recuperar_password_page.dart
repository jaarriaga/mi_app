import 'dart:math';

import 'package:flutter/material.dart';

import '../mail_helper.dart';
import '../sqlhelper.dart';

class RecuperarPasswordPage extends StatefulWidget {
  const RecuperarPasswordPage({super.key});

  @override
  State<RecuperarPasswordPage> createState() => _RecuperarPasswordPageState();
}

class _RecuperarPasswordPageState extends State<RecuperarPasswordPage> {
  final TextEditingController correoController = TextEditingController();

  bool cargando = false;

  // =========================================================
  // GENERAR CONTRASEÑA TEMPORAL
  // =========================================================

  String generarPasswordTemporal() {
    const caracteres =
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
        'abcdefghijklmnopqrstuvwxyz'
        '0123456789';

    final random = Random.secure();

    return List.generate(10, (index) => caracteres[random.nextInt(caracteres.length)]).join();
  }

  // =========================================================
  // RECUPERAR CONTRASEÑA
  // =========================================================

  Future<void> recuperarPassword() async {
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
      await SQLHelper.actualizarPasswordPorCorreo(correo: correo, nuevaPassword: passwordTemporal);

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
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mensaje)));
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

    super.dispose();
  }

  // =========================================================
  // INTERFAZ
  // =========================================================

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Recuperar contraseña')),
      body: Padding(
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
                    ? const SizedBox(width: 25, height: 25, child: CircularProgressIndicator())
                    : const Text('Enviar contraseña temporal'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
