import '../widgets/responsive_body.dart';
import 'login_page.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';

class EditarPerfilPage extends StatefulWidget {
  const EditarPerfilPage({super.key});

  @override
  State<EditarPerfilPage> createState() => _EditarPerfilPageState();
}

class _EditarPerfilPageState extends State<EditarPerfilPage> {
  final nombreController = TextEditingController();
  final correoController = TextEditingController();
  final descripcionController = TextEditingController();

  final passwordActualController = TextEditingController();
  final nuevaPasswordController = TextEditingController();
  final confirmarPasswordController = TextEditingController();

  bool cargando = true;
  String? _correoOriginal;
  bool guardandoPerfil = false;
  bool cambiandoPassword = false;

  bool ocultarActual = true;
  bool ocultarNueva = true;
  bool ocultarConfirmacion = true;

  @override
  void initState() {
    super.initState();
    cargarPerfil();
  }

  // =========================================================
  // CARGAR PERFIL
  // =========================================================

  Future<void> cargarPerfil() async {
    try {
      final perfil = await SQLHelper.obtenerMiPerfil();

      if (!mounted) return;

      if (perfil == null) {
        mostrarMensaje('No se pudo cargar el perfil');
        Navigator.pop(context);
        return;
      }

      nombreController.text = perfil['nombre']?.toString() ?? '';
      correoController.text = perfil['correo']?.toString() ?? '';
      _correoOriginal = correoController.text;
      descripcionController.text = perfil['desc']?.toString() ?? '';
    } catch (e) {
      if (!mounted) return;

      mostrarMensaje('No se pudo cargar el perfil');
    } finally {
      if (mounted) {
        setState(() {
          cargando = false;
        });
      }
    }
  }

  // =========================================================
  // GUARDAR DATOS PERSONALES
  // =========================================================

  Future<void> guardarPerfil() async {
    final nombre = nombreController.text.trim();
    final correo = correoController.text.trim();
    final descripcion = descripcionController.text.trim();

    if (nombre.isEmpty || correo.isEmpty) {
      mostrarMensaje('Completa nombre y correo');
      return;
    }

    setState(() {
      guardandoPerfil = true;
    });

    try {
      await SQLHelper.actualizarMiPerfil(
        nombre: nombre,
        correo: correo,
        descripcion: descripcion,
      );

      if (!mounted) return;

      mostrarMensaje('Perfil actualizado correctamente');
      if (SQLHelper.usaBackend &&
          correo.trim().toLowerCase() != _correoOriginal?.toLowerCase()) {
        SQLHelper.cerrarSesion();
        Navigator.pushAndRemoveUntil(
          context,
          MaterialPageRoute<void>(builder: (_) => const LoginPage()),
          (_) => false,
        );
      }
    } catch (e) {
      if (!mounted) return;

      final mensaje = e.toString().replaceFirst('Exception: ', '');
      mostrarMensaje(mensaje);
    } finally {
      if (mounted) {
        setState(() {
          guardandoPerfil = false;
        });
      }
    }
  }

  // =========================================================
  // CAMBIAR CONTRASEÑA
  // =========================================================

  Future<void> cambiarPassword() async {
    final passwordActual = passwordActualController.text;
    final nuevaPassword = nuevaPasswordController.text;
    final confirmarPassword = confirmarPasswordController.text;

    if (passwordActual.isEmpty ||
        nuevaPassword.isEmpty ||
        confirmarPassword.isEmpty) {
      mostrarMensaje('Completa los tres campos de contraseña');
      return;
    }

    if (nuevaPassword != confirmarPassword) {
      mostrarMensaje('Las nuevas contraseñas no coinciden');
      return;
    }

    setState(() {
      cambiandoPassword = true;
    });

    try {
      await SQLHelper.cambiarMiPassword(
        passwordActual: passwordActual,
        nuevaPassword: nuevaPassword,
      );

      if (!mounted) return;

      passwordActualController.clear();
      nuevaPasswordController.clear();
      confirmarPasswordController.clear();

      mostrarMensaje('Contraseña actualizada correctamente');
      if (SQLHelper.usaBackend) {
        SQLHelper.cerrarSesion();
        Navigator.pushAndRemoveUntil(
          context,
          MaterialPageRoute<void>(builder: (_) => const LoginPage()),
          (_) => false,
        );
      }
    } catch (e) {
      if (!mounted) return;

      final mensaje = e.toString().replaceFirst('Exception: ', '');
      mostrarMensaje(mensaje);
    } finally {
      if (mounted) {
        setState(() {
          cambiandoPassword = false;
        });
      }
    }
  }

  // =========================================================
  // MENSAJES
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
    nombreController.dispose();
    correoController.dispose();
    descripcionController.dispose();
    passwordActualController.dispose();
    nuevaPasswordController.dispose();
    confirmarPasswordController.dispose();

    super.dispose();
  }

  // =========================================================
  // INTERFAZ
  // =========================================================

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Editar perfil')),
      body: ResponsiveBody(
        maxWidth: 600,
        child: cargando
            ? const Center(child: CircularProgressIndicator())
            : SingleChildScrollView(
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Datos personales',
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      'Aquí puedes modificar la información de tu cuenta.',
                    ),
                    const SizedBox(height: 20),

                    TextField(
                      controller: nombreController,
                      textCapitalization: TextCapitalization.words,
                      decoration: const InputDecoration(
                        labelText: 'Nombre',
                        border: OutlineInputBorder(),
                        prefixIcon: Icon(Icons.person),
                      ),
                    ),

                    const SizedBox(height: 15),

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

                    TextField(
                      controller: descripcionController,
                      maxLines: 3,
                      maxLength: 150,
                      decoration: const InputDecoration(
                        labelText: 'Descripción (opcional)',
                        border: OutlineInputBorder(),
                        prefixIcon: Icon(Icons.description),
                      ),
                    ),

                    const SizedBox(height: 5),

                    ElevatedButton.icon(
                      onPressed: guardandoPerfil ? null : guardarPerfil,
                      icon: const Icon(Icons.save),
                      label: Text(
                        guardandoPerfil ? 'Guardando...' : 'Guardar cambios',
                      ),
                    ),

                    const SizedBox(height: 35),
                    const Divider(),
                    const SizedBox(height: 20),

                    const Text(
                      'Seguridad',
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      'Para cambiar tu contraseña debes escribir primero tu contraseña actual.',
                    ),
                    const SizedBox(height: 20),

                    TextField(
                      controller: passwordActualController,
                      obscureText: ocultarActual,
                      decoration: InputDecoration(
                        labelText: 'Contraseña actual',
                        border: const OutlineInputBorder(),
                        prefixIcon: const Icon(Icons.lock_outline),
                        suffixIcon: IconButton(
                          onPressed: () {
                            setState(() {
                              ocultarActual = !ocultarActual;
                            });
                          },
                          icon: Icon(
                            ocultarActual
                                ? Icons.visibility
                                : Icons.visibility_off,
                          ),
                        ),
                      ),
                    ),

                    const SizedBox(height: 15),

                    TextField(
                      controller: nuevaPasswordController,
                      obscureText: ocultarNueva,
                      decoration: InputDecoration(
                        labelText: 'Nueva contraseña',
                        helperText: 'Mínimo 8 caracteres, una mayúscula, una minúscula y un número.',
                        border: const OutlineInputBorder(),
                        prefixIcon: const Icon(Icons.password),
                        suffixIcon: IconButton(
                          onPressed: () {
                            setState(() {
                              ocultarNueva = !ocultarNueva;
                            });
                          },
                          icon: Icon(
                            ocultarNueva
                                ? Icons.visibility
                                : Icons.visibility_off,
                          ),
                        ),
                      ),
                    ),

                    const SizedBox(height: 15),

                    TextField(
                      controller: confirmarPasswordController,
                      obscureText: ocultarConfirmacion,
                      decoration: InputDecoration(
                        labelText: 'Confirmar nueva contraseña',
                        border: const OutlineInputBorder(),
                        prefixIcon: const Icon(Icons.password),
                        suffixIcon: IconButton(
                          onPressed: () {
                            setState(() {
                              ocultarConfirmacion = !ocultarConfirmacion;
                            });
                          },
                          icon: Icon(
                            ocultarConfirmacion
                                ? Icons.visibility
                                : Icons.visibility_off,
                          ),
                        ),
                      ),
                    ),

                    const SizedBox(height: 20),

                    ElevatedButton.icon(
                      onPressed: cambiandoPassword ? null : cambiarPassword,
                      icon: const Icon(Icons.lock_reset),
                      label: Text(
                        cambiandoPassword
                            ? 'Actualizando...'
                            : 'Cambiar contraseña',
                      ),
                    ),
                  ],
                ),
              ),
      ),
    );
  }
}
