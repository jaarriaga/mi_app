import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';

class EditarUsuarioPage extends StatefulWidget {
  final Map<String, dynamic> usuario;

  const EditarUsuarioPage({super.key, required this.usuario});

  @override
  State<EditarUsuarioPage> createState() => _EditarUsuarioPageState();
}

class _EditarUsuarioPageState extends State<EditarUsuarioPage> {
  final _formKey = GlobalKey<FormState>();

  late TextEditingController nombreController;

  late TextEditingController descripcionController;

  late TextEditingController correoController;

  late TextEditingController passwordController;

  bool ocultarPassword = true;

  bool cargando = false;

  late int roleId;

  // =========================================================
  // CARGAR DATOS DEL USUARIO
  // =========================================================

  @override
  void initState() {
    super.initState();

    nombreController = TextEditingController(
      text: widget.usuario['nombre']?.toString() ?? '',
    );

    descripcionController = TextEditingController(
      text: widget.usuario['desc']?.toString() ?? '',
    );

    correoController = TextEditingController(
      text: widget.usuario['correo']?.toString() ?? '',
    );

    // La contraseña se deja vacía.
    //
    // Si el administrador no escribe nada,
    // se conserva la contraseña actual.
    passwordController = TextEditingController();

    roleId = widget.usuario['role_id'] as int;
  }

  // =========================================================
  // GUARDAR CAMBIOS
  // =========================================================

  Future<void> guardarCambios() async {
    if (!_formKey.currentState!.validate()) {
      return;
    }

    final int usuarioId = widget.usuario['id'] as int;

    // Protección adicional
    if (usuarioId == SQLHelper.usuarioActualId) {
      mostrarMensaje('No puedes editar tu propia cuenta de administrador');

      return;
    }

    final nombre = nombreController.text.trim();

    final descripcion = descripcionController.text.trim();

    final correo = correoController.text.trim();

    final password = passwordController.text;

    setState(() {
      cargando = true;
    });

    try {
      // ===============================================
      // VERIFICAR QUE EL CORREO NO PERTENEZCA
      // A OTRO USUARIO
      // ===============================================

      final correoExiste = await SQLHelper.existeCorreoEnOtroUsuario(
        correo: correo,
        usuarioId: usuarioId,
      );

      if (correoExiste) {
        if (!mounted) return;

        mostrarMensaje('El correo ya está registrado por otro usuario');

        return;
      }

      // ===============================================
      // ACTUALIZAR
      // ===============================================

      final resultado = await SQLHelper.actualizarUsuarioCompleto(
        id: usuarioId,
        nombre: nombre,
        descripcion: descripcion,
        correo: correo,
        password: password,
        roleId: roleId,
      );

      if (!mounted) return;

      if (resultado == 0) {
        mostrarMensaje('No se pudo actualizar el usuario');

        return;
      }

      Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;

      mostrarMensaje('No se pudo actualizar el usuario');
    } finally {
      if (mounted) {
        setState(() {
          cargando = false;
        });
      }
    }
  }

  // =========================================================
  // MENSAJE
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

    descripcionController.dispose();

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
      appBar: AppBar(title: const Text('Editar usuario')),

      body: ResponsiveBody(
        maxWidth: 600,
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),

          child: Form(
            key: _formKey,

            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,

              children: [
                // ==========================================
                // NOMBRE
                // ==========================================

                TextFormField(
                  controller: nombreController,

                  decoration: const InputDecoration(
                    labelText: 'Nombre',

                    border: OutlineInputBorder(),

                    errorStyle: TextStyle(color: Colors.red),
                  ),

                  validator: (value) {
                    final nombre = value?.trim() ?? '';

                    if (nombre.length < 3 || nombre.length > 30) {
                      return 'Nombre inválido';
                    }

                    return null;
                  },
                ),

                const SizedBox(height: 15),

                // ==========================================
                // DESCRIPCIÓN
                // ==========================================
                TextFormField(
                  controller: descripcionController,

                  decoration: const InputDecoration(
                    labelText: 'Descripción',
                    border: OutlineInputBorder(),
                  ),
                ),

                const SizedBox(height: 15),

                // ==========================================
                // CORREO
                // ==========================================
                TextFormField(
                  controller: correoController,

                  keyboardType: TextInputType.emailAddress,

                  decoration: const InputDecoration(
                    labelText: 'Correo',

                    border: OutlineInputBorder(),

                    errorStyle: TextStyle(color: Colors.red),
                  ),

                  validator: (value) {
                    final correo = value?.trim() ?? '';

                    if (correo.isEmpty) {
                      return 'Correo inválido';
                    }

                    if (!correo.contains('@') || !correo.contains('.')) {
                      return 'Correo inválido';
                    }

                    final regex = RegExp(r'^[^@]+@[^@]+\.[^@]+$');

                    if (!regex.hasMatch(correo)) {
                      return 'Correo inválido';
                    }

                    return null;
                  },
                ),

                const SizedBox(height: 15),

                // ==========================================
                // CONTRASEÑA
                // ==========================================
                TextFormField(
                  controller: passwordController,

                  obscureText: ocultarPassword,

                  decoration: InputDecoration(
                    labelText: 'Nueva contraseña',

                    border: const OutlineInputBorder(),

                    errorStyle: const TextStyle(color: Colors.red),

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

                  validator: (value) {
                    final password = value ?? '';

                    // Si está vacío,
                    // conserva la contraseña actual.
                    if (password.isEmpty) {
                      return null;
                    }

                    if (password.length < 8) {
                      return 'Contraseña inválida';
                    }

                    if (!RegExp(r'[A-Z]').hasMatch(password)) {
                      return 'Contraseña inválida';
                    }

                    if (!RegExp(r'[a-z]').hasMatch(password)) {
                      return 'Contraseña inválida';
                    }

                    if (!RegExp(r'[0-9]').hasMatch(password)) {
                      return 'Contraseña inválida';
                    }

                    return null;
                  },
                ),

                const SizedBox(height: 6),

                // ==========================================
                // MENSAJE AMARILLO SIEMPRE VISIBLE
                // ==========================================
                const Text(
                  'Si no deseas cambiar la contraseña, déjala vacía.\n'
                  'Si escribes una nueva, debe tener mínimo 8 caracteres, '
                  'una mayúscula, una minúscula y un número.',
                  style: TextStyle(
                    color: Colors.amber,
                    fontWeight: FontWeight.bold,
                    fontSize: 12,
                  ),
                ),

                const SizedBox(height: 15),

                // ==========================================
                // ROL
                // ==========================================
                DropdownButtonFormField<int>(
                  initialValue: roleId,

                  decoration: const InputDecoration(
                    labelText: 'Rol',
                    border: OutlineInputBorder(),
                  ),

                  items: const [
                    DropdownMenuItem(value: 1, child: Text('Administrador')),
                    DropdownMenuItem(value: 2, child: Text('Usuario')),
                  ],

                  onChanged: (value) {
                    if (value != null) {
                      setState(() {
                        roleId = value;
                      });
                    }
                  },
                ),

                const SizedBox(height: 25),

                // ==========================================
                // GUARDAR
                // ==========================================
                SizedBox(
                  width: double.infinity,

                  child: ElevatedButton.icon(
                    onPressed: cargando ? null : guardarCambios,

                    icon: const Icon(Icons.save),

                    label: cargando
                        ? const SizedBox(
                            width: 25,
                            height: 25,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Text('Guardar cambios'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
