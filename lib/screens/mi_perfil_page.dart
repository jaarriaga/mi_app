import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';
import '../theme_controller.dart';
import 'editar_perfil_page.dart';

class MiPerfilPage extends StatefulWidget {
  const MiPerfilPage({super.key});

  @override
  State<MiPerfilPage> createState() => _MiPerfilPageState();
}

class _MiPerfilPageState extends State<MiPerfilPage> {
  Map<String, dynamic>? perfil;
  bool cargando = true;

  @override
  void initState() {
    super.initState();
    cargarPerfil();
  }

  Future<void> cargarPerfil() async {
    try {
      final datos = await SQLHelper.obtenerMiPerfil();

      if (!mounted) return;

      setState(() {
        perfil = datos;
        cargando = false;
      });
    } catch (e) {
      if (!mounted) return;

      setState(() {
        cargando = false;
      });
    }
  }

  Future<void> abrirEditarPerfil() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (context) => const EditarPerfilPage()),
    );

    await cargarPerfil();
  }

  @override
  Widget build(BuildContext context) {
    final nombre = perfil?['nombre']?.toString() ?? 'Usuario';
    final correo = perfil?['correo']?.toString() ?? '';

    return Scaffold(
      appBar: AppBar(title: const Text('Mi perfil')),
      body: ResponsiveBody(
        maxWidth: 600,
        child: cargando
            ? const Center(child: CircularProgressIndicator())
            : Padding(
                padding: const EdgeInsets.all(20),
                child: SingleChildScrollView(
                  child: Column(
                    children: [
                      const SizedBox(height: 30),

                      const CircleAvatar(
                        radius: 45,
                        child: Icon(Icons.person, size: 50),
                      ),

                      const SizedBox(height: 15),

                      Text(
                        nombre,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.bold,
                        ),
                      ),

                      if (correo.isNotEmpty) ...[
                        const SizedBox(height: 5),
                        Text(
                          correo,
                          textAlign: TextAlign.center,
                          style: TextStyle(color: Colors.grey.shade700),
                        ),
                      ],

                      const SizedBox(height: 8),

                      const Text(
                        'Selecciona la opción que deseas administrar',
                        textAlign: TextAlign.center,
                      ),

                      const SizedBox(height: 35),

                      Card(
                        child: ListTile(
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 20,
                            vertical: 12,
                          ),
                          leading: const CircleAvatar(
                            child: Icon(Icons.manage_accounts),
                          ),
                          title: const Text(
                            'Editar perfil',
                            style: TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                          subtitle: const Text(
                            'Modificar nombre, correo, descripción o contraseña',
                          ),
                          trailing: const Icon(Icons.arrow_forward_ios),
                          onTap: abrirEditarPerfil,
                        ),
                      ),

                      const SizedBox(height: 12),

                      Card(
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 20,
                            vertical: 12,
                          ),
                          child: ValueListenableBuilder<ThemeMode>(
                            valueListenable: ThemeController.mode,
                            builder: (context, tema, _) => Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  'Configuración',
                                  style: TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                                const SizedBox(height: 12),
                                const Text('Tema de la interfaz'),
                                DropdownButton<ThemeMode>(
                                  isExpanded: true,
                                  value: tema,
                                  items: const [
                                    DropdownMenuItem(
                                      value: ThemeMode.system,
                                      child: Text('Usar tema del dispositivo'),
                                    ),
                                    DropdownMenuItem(
                                      value: ThemeMode.light,
                                      child: Text('Claro'),
                                    ),
                                    DropdownMenuItem(
                                      value: ThemeMode.dark,
                                      child: Text('Oscuro'),
                                    ),
                                  ],
                                  onChanged: (nuevoTema) async {
                                    if (nuevoTema == null) return;
                                    try {
                                      await ThemeController.cambiarTema(
                                        nuevoTema,
                                      );
                                    } catch (_) {
                                      if (context.mounted) {
                                        ScaffoldMessenger.of(context)
                                            .showSnackBar(
                                              const SnackBar(
                                                content: Text(
                                                  'No se pudo guardar el tema',
                                                ),
                                              ),
                                            );
                                      }
                                    }
                                  },
                                ),
                              ],
                            ),
                          ),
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
