import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../sqlhelper.dart';
import '../theme_controller.dart';
import 'admin_page.dart';
import 'usuario_page.dart';

class VerificarCodigoPage extends StatefulWidget {
  const VerificarCodigoPage({
    super.key,
    required this.usuarioId,
    required this.correo,
  });

  final int usuarioId;
  final String correo;

  @override
  State<VerificarCodigoPage> createState() => _VerificarCodigoPageState();
}

class _VerificarCodigoPageState extends State<VerificarCodigoPage> {
  final codigoController = TextEditingController();
  bool cargando = false;

  @override
  void dispose() {
    codigoController.dispose();
    super.dispose();
  }

  Future<void> verificar() async {
    final codigo = codigoController.text.trim();
    if (codigo.length != 6) {
      mostrarMensaje('Ingresa el código de 6 dígitos');
      return;
    }
    setState(() => cargando = true);
    try {
      final roleId = await SQLHelper.verificarCodigoInicioSesion(widget.usuarioId, codigo);
      if (!mounted) return;
      if (roleId == null) {
        codigoController.clear();
        mostrarMensaje('Código incorrecto o vencido. Después de 5 intentos, inicia sesión de nuevo.');
        return;
      }
      await ThemeController.cargarUsuario(widget.usuarioId);
      if (!mounted) return;
      Navigator.pushAndRemoveUntil(
        context,
        MaterialPageRoute(
          builder: (context) => roleId == 1 ? const AdminPage() : const UsuarioPage(),
        ),
        (route) => false,
      );
    } catch (_) {
      if (mounted) mostrarMensaje('No se pudo verificar el código');
    } finally {
      if (mounted) setState(() => cargando = false);
    }
  }

  void mostrarMensaje(String mensaje) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(mensaje)));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Verificar inicio de sesión')),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.mark_email_read_outlined, size: 64),
                const SizedBox(height: 20),
                Text(
                  'Enviamos un código de 6 dígitos a ${widget.correo}. Vence en 5 minutos.',
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 24),
                TextField(
                  controller: codigoController,
                  autofocus: true,
                  keyboardType: TextInputType.number,
                  textInputAction: TextInputAction.done,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
                  decoration: const InputDecoration(
                    labelText: 'Código de verificación',
                    border: OutlineInputBorder(),
                  ),
                  onSubmitted: (_) => cargando ? null : verificar(),
                ),
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: cargando ? null : verificar,
                    child: cargando
                        ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator())
                        : const Text('Verificar y entrar'),
                  ),
                ),
                TextButton(
                  onPressed: cargando ? null : () => Navigator.pop(context),
                  child: const Text('Volver al inicio de sesión'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
