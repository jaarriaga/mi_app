import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';

class RegistroPage extends StatefulWidget {
  const RegistroPage({super.key});

  @override
  State<RegistroPage> createState() => _RegistroPageState();
}

class _RegistroPageState extends State<RegistroPage> {
  final _formKey = GlobalKey<FormState>();

  final nombreController = TextEditingController();
  final apellidoPaternoController = TextEditingController();
  final apellidoMaternoController = TextEditingController();
  final descripcionController = TextEditingController();
  final correoController = TextEditingController();
  final passwordController = TextEditingController();

  bool cargando = false;
  bool ocultarPassword = true;

  String get nombreCompleto => [
    nombreController.text,
    apellidoPaternoController.text,
    apellidoMaternoController.text,
  ].map((parte) => parte.trim().replaceAll(RegExp(r'\s+'), ' ')).join(' ');

  bool tieneMasDeTresLetras(String valor) =>
      RegExp(r'[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]').allMatches(valor).length > 3;

  Future<void> registrarUsuario() async {
    // Valida todos los TextFormField
    if (!_formKey.currentState!.validate()) {
      return;
    }

    final nombre = nombreCompleto;
    final descripcion = descripcionController.text.trim();
    final correo = correoController.text.trim();
    final password = passwordController.text;

    setState(() {
      cargando = true;
    });

    try {
      final existe = await SQLHelper.existeCorreo(correo);

      if (existe) {
        if (!mounted) return;

        mostrarMensaje('El correo ya está registrado');
        return;
      }

      await SQLHelper.crearUsuario(
        nombre: nombre,
        descripcion: descripcion,
        password: password,
        correo: correo,

        // Todos los registros públicos son usuarios normales
        roleId: 2,
      );

      if (!mounted) return;

      mostrarMensaje('Usuario registrado correctamente');

      Navigator.pop(context);
    } catch (e) {
      if (!mounted) return;

      mostrarMensaje('No se pudo registrar el usuario');
    } finally {
      if (mounted) {
        setState(() {
          cargando = false;
        });
      }
    }
  }

  void mostrarMensaje(String mensaje) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(mensaje)));
  }

  @override
  void dispose() {
    nombreController.dispose();
    apellidoPaternoController.dispose();
    apellidoMaternoController.dispose();
    descripcionController.dispose();
    correoController.dispose();
    passwordController.dispose();

    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Registro de usuario')),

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
                // NOMBRE COMPLETO
                // ==========================================

                TextFormField(
                  controller: nombreController,

                  textCapitalization: TextCapitalization.words,

                  decoration: const InputDecoration(
                    labelText: 'Nombre(s)',
                    border: OutlineInputBorder(),

                    errorStyle: TextStyle(color: Colors.red),
                  ),

                  validator: (value) {
                    final nombre = value?.trim() ?? '';
                    if (nombre.isEmpty) return 'Ingresa tu nombre';
                    if (!tieneMasDeTresLetras(nombre)) {
                      return 'El nombre debe tener más de 3 letras';
                    }
                    return null;
                  },
                ),

                const SizedBox(height: 15),

                TextFormField(
                  controller: apellidoPaternoController,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(
                    labelText: 'Apellido paterno',
                    border: OutlineInputBorder(),
                    errorStyle: TextStyle(color: Colors.red),
                  ),
                  validator: (value) {
                    final apellido = value?.trim() ?? '';
                    if (apellido.isEmpty) return 'Ingresa tu apellido paterno';
                    if (!tieneMasDeTresLetras(apellido)) {
                      return 'El apellido paterno debe tener más de 3 letras';
                    }
                    return null;
                  },
                ),

                const SizedBox(height: 15),

                TextFormField(
                  controller: apellidoMaternoController,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(
                    labelText: 'Apellido materno',
                    border: OutlineInputBorder(),
                    errorStyle: TextStyle(color: Colors.red),
                  ),
                  validator: (value) {
                    final apellido = value?.trim() ?? '';
                    if (apellido.isEmpty) return 'Ingresa tu apellido materno';
                    if (!tieneMasDeTresLetras(apellido)) {
                      return 'El apellido materno debe tener más de 3 letras';
                    }
                    if (nombreCompleto.length > 30) {
                      return 'El nombre completo no puede superar 30 caracteres';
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
                    final correo = value ?? '';

                    if (correo.trim().isEmpty) {
                      return 'Correo inválido';
                    }

                    if (RegExp(r'\s').hasMatch(correo)) {
                      return 'El correo no puede contener espacios';
                    }

                    // Debe contener @ y .
                    if (!correo.contains('@') || !correo.contains('.')) {
                      return 'Correo inválido';
                    }

                    // Validación de estructura básica del correo
                    final correoRegex = RegExp(r'^[^@]+@[^@]+\.[^@]+$');

                    if (!correoRegex.hasMatch(correo)) {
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
                    labelText: 'Contraseña',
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

                    if (password.isEmpty) {
                      return 'Contraseña inválida';
                    }

                    // Mínimo 8 caracteres
                    if (password.length < 8) {
                      return 'Contraseña inválida';
                    }

                    // Debe tener al menos una mayúscula
                    if (!RegExp(r'[A-Z]').hasMatch(password)) {
                      return 'Contraseña inválida';
                    }

                    // Debe tener al menos una minúscula
                    if (!RegExp(r'[a-z]').hasMatch(password)) {
                      return 'Contraseña inválida';
                    }

                    // Debe tener al menos un número
                    if (!RegExp(r'[0-9]').hasMatch(password)) {
                      return 'Contraseña inválida';
                    }

                    return null;
                  },
                ),

                // ==========================================
                // AVISO DE CONTRASEÑA
                // SIEMPRE VISIBLE
                // ==========================================
                const SizedBox(height: 6),

                const Text(
                  'La contraseña debe tener mínimo 8 caracteres, '
                  'una letra mayúscula, una letra minúscula y un número.',
                  style: TextStyle(
                    color: Colors.amber,
                    fontWeight: FontWeight.bold,
                    fontSize: 12,
                  ),
                ),

                const SizedBox(height: 25),

                // ==========================================
                // BOTÓN REGISTRAR
                // ==========================================
                SizedBox(
                  width: double.infinity,

                  child: ElevatedButton(
                    onPressed: cargando ? null : registrarUsuario,

                    child: cargando
                        ? const SizedBox(
                            width: 25,
                            height: 25,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Text('Registrar usuario'),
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
