import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';
import '../theme_controller.dart';
import 'editar_usuario_page.dart';
import 'login_page.dart';
import 'pedidos_admin_page.dart';
import 'pedidos_digitales_page.dart';
import 'productos_admin_page.dart';
import 'reporte_rendimiento_page.dart';

class AdminPage extends StatefulWidget {
  const AdminPage({super.key});

  @override
  State<AdminPage> createState() => _AdminPageState();
}

class _AdminPageState extends State<AdminPage> {
  List<Map<String, dynamic>> usuarios = [];
  bool cargando = true;
  bool mostrarCrudUsuarios = false;

  @override
  void initState() {
    super.initState();
    cargarUsuarios();
  }

  // =========================================================
  // CARGAR USUARIOS
  // =========================================================

  Future<void> cargarUsuarios() async {
    if (mounted) {
      setState(() {
        cargando = true;
      });
    }

    try {
      final datos = await SQLHelper.obtenerUsuariosConRol();

      if (!mounted) return;

      setState(() {
        usuarios = datos;
      });
    } catch (e) {
      if (!mounted) return;
      mostrarMensaje('No se pudieron cargar los usuarios');
    } finally {
      if (mounted) {
        setState(() {
          cargando = false;
        });
      }
    }
  }

  // =========================================================
  // NAVEGACIÓN DEL PANEL
  // =========================================================

  void abrirUsuarios() {
    setState(() {
      mostrarCrudUsuarios = true;
    });
  }

  void regresarAlMenu() {
    setState(() {
      mostrarCrudUsuarios = false;
    });
  }

  Future<void> abrirProductos() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (context) => const ProductosAdminPage()),
    );
  }

  Future<void> abrirPedidos() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (context) => const PedidosAdminPage()),
    );
  }

  Future<void> abrirReporte() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (context) => const ReporteRendimientoPage()),
    );
  }

  // =========================================================
  // EDITAR USUARIO
  // =========================================================

  Future<void> editarUsuario(Map<String, dynamic> usuario) async {
    final int usuarioId = usuario['id'] as int;

    if (usuarioId == SQLHelper.usuarioActualId) {
      mostrarMensaje('No puedes editar tu propia cuenta de administrador');
      return;
    }

    final actualizado = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (context) => EditarUsuarioPage(usuario: usuario),
      ),
    );

    if (!mounted) return;

    if (actualizado == true) {
      await cargarUsuarios();

      if (!mounted) return;
      mostrarMensaje('Usuario actualizado correctamente');
    }
  }

  // =========================================================
  // ELIMINAR USUARIO
  // =========================================================

  Future<void> confirmarEliminar(Map<String, dynamic> usuario) async {
    final int usuarioId = usuario['id'] as int;
    final String nombre = usuario['nombre']?.toString() ?? '';

    if (usuarioId == SQLHelper.usuarioActualId) {
      mostrarMensaje('No puedes eliminar tu propia cuenta de administrador');
      return;
    }

    final confirmar = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) {
        return AlertDialog(
          title: const Text('Confirmar eliminación'),
          content: Text(
            '¿Estás seguro de que deseas eliminar al usuario "$nombre"?',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: const Text('Cancelar'),
            ),
            ElevatedButton.icon(
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.red,
                foregroundColor: Colors.white,
              ),
              onPressed: () => Navigator.pop(dialogContext, true),
              icon: const Icon(Icons.delete),
              label: const Text('Eliminar'),
            ),
          ],
        );
      },
    );

    if (confirmar != true) return;

    try {
      final resultado = await SQLHelper.eliminarUsuario(usuarioId);

      if (!mounted) return;

      if (resultado == 0) {
        mostrarMensaje('No se pudo eliminar el usuario');
        return;
      }

      await cargarUsuarios();

      if (!mounted) return;
      mostrarMensaje('Usuario eliminado correctamente');
    } catch (e) {
      if (!mounted) return;
      mostrarMensaje('No se pudo eliminar el usuario');
    }
  }

  // =========================================================
  // SESIÓN / MENSAJES
  // =========================================================

  void cerrarSesion() {
    SQLHelper.cerrarSesion();
    ThemeController.cerrarSesion();

    Navigator.pushAndRemoveUntil(
      context,
      MaterialPageRoute(builder: (context) => const LoginPage()),
      (route) => false,
    );
  }

  void mostrarMensaje(String mensaje) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(mensaje)));
  }

  // =========================================================
  // MENÚ PRINCIPAL DEL ADMINISTRADOR
  // =========================================================

  Widget construirMenuAdministrador() {
    return AdaptiveMenu(
      padding: const EdgeInsets.all(20),
      children: [
        const SizedBox(height: 10),
        const Icon(Icons.admin_panel_settings, size: 80),
        const SizedBox(height: 15),
        const Text(
          'Panel de administración',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 26, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 8),
        const Text(
          'Selecciona lo que deseas administrar',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 16),
        ),
        const SizedBox(height: 30),

        Card(
          elevation: 3,
          child: ListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 20,
              vertical: 15,
            ),
            leading: const CircleAvatar(
              radius: 28,
              child: Icon(Icons.people, size: 30),
            ),
            title: const Text(
              'Usuarios',
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
            ),
            subtitle: const Padding(
              padding: EdgeInsets.only(top: 5),
              child: Text('Consultar, editar y eliminar usuarios registrados'),
            ),
            trailing: const Icon(Icons.arrow_forward_ios),
            onTap: abrirUsuarios,
          ),
        ),

        const SizedBox(height: 15),

        Card(
          elevation: 3,
          child: ListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 20,
              vertical: 15,
            ),
            leading: const CircleAvatar(
              radius: 28,
              child: Icon(Icons.inventory_2, size: 30),
            ),
            title: const Text(
              'Productos',
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
            ),
            subtitle: const Padding(
              padding: EdgeInsets.only(top: 5),
              child: Text('Agregar, modificar y eliminar productos'),
            ),
            trailing: const Icon(Icons.arrow_forward_ios),
            onTap: abrirProductos,
          ),
        ),

        const SizedBox(height: 15),

        Card(
          elevation: 3,
          child: ListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 20,
              vertical: 15,
            ),
            leading: const CircleAvatar(
              radius: 28,
              child: Icon(Icons.receipt_long, size: 30),
            ),
            title: const Text(
              'Pedidos',
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
            ),
            subtitle: const Padding(
              padding: EdgeInsets.only(top: 5),
              child: Text('Consultar pedidos y cambiar su estado'),
            ),
            trailing: const Icon(Icons.arrow_forward_ios),
            onTap: abrirPedidos,
          ),
        ),

        const SizedBox(height: 15),

        Card(
          elevation: 3,
          child: ListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 20,
              vertical: 15,
            ),
            leading: const CircleAvatar(
              radius: 28,
              child: Icon(Icons.bar_chart, size: 30),
            ),
            title: const Text(
              'Reporte de rendimiento',
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
            ),
            subtitle: const Padding(
              padding: EdgeInsets.only(top: 5),
              child: Text('Consultar ventas, ingresos y actividad reciente'),
            ),
            trailing: const Icon(Icons.arrow_forward_ios),
            onTap: abrirReporte,
          ),
        ),

        const SizedBox(height: 35),

        Card(
          child: ListTile(
            leading: const Icon(Icons.fact_check),
            title: const Text('Incidencias de compras digitales'),
            subtitle: const Text(
              'Pagos confirmados y resultados Gestopago. Requiere acceso autorizado en el backend.',
            ),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute<void>(
                builder: (_) => const PedidosDigitalesPage(revision: true),
              ),
            ),
          ),
        ),

        SizedBox(
          width: double.infinity,
          child: ElevatedButton.icon(
            style: ElevatedButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 15),
            ),
            onPressed: cerrarSesion,
            icon: const Icon(Icons.logout),
            label: const Text('Cerrar sesión'),
          ),
        ),
      ],
    );
  }

  // =========================================================
  // CRUD VISUAL DE USUARIOS
  // =========================================================

  Widget construirCrudUsuarios() {
    if (cargando) {
      return const Center(child: CircularProgressIndicator());
    }

    if (usuarios.isEmpty) {
      return const Center(child: Text('No hay usuarios registrados'));
    }

    return RefreshIndicator(
      onRefresh: cargarUsuarios,
      child: ListView.builder(
        padding: const EdgeInsets.all(10),
        itemCount: usuarios.length,
        itemBuilder: (context, index) {
          final usuario = usuarios[index];
          final int usuarioId = usuario['id'] as int;
          final String nombre = usuario['nombre']?.toString() ?? '';
          final bool esUsuarioActual = usuarioId == SQLHelper.usuarioActualId;

          return Card(
            margin: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
            child: Padding(
              padding: const EdgeInsets.all(5),
              child: ListTile(
                leading: CircleAvatar(
                  child: Text(
                    nombre.isNotEmpty ? nombre[0].toUpperCase() : '?',
                  ),
                ),
                title: Text(nombre),
                subtitle: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(usuario['correo']?.toString() ?? ''),
                    Text('Rol: ${usuario['rol']}'),
                    if (esUsuarioActual)
                      const Padding(
                        padding: EdgeInsets.only(top: 3),
                        child: Text(
                          'Cuenta actual - protegida',
                          style: TextStyle(fontWeight: FontWeight.bold),
                        ),
                      ),
                  ],
                ),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    IconButton(
                      tooltip: esUsuarioActual
                          ? 'No puedes editar tu cuenta'
                          : 'Editar usuario',
                      style: IconButton.styleFrom(
                        backgroundColor: esUsuarioActual
                            ? Colors.grey.shade300
                            : Colors.orange,
                        foregroundColor: esUsuarioActual
                            ? Colors.grey.shade600
                            : Colors.white,
                      ),
                      onPressed: esUsuarioActual
                          ? null
                          : () => editarUsuario(usuario),
                      icon: const Icon(Icons.edit),
                    ),
                    const SizedBox(width: 5),
                    IconButton(
                      tooltip: esUsuarioActual
                          ? 'No puedes eliminar tu cuenta'
                          : 'Eliminar usuario',
                      style: IconButton.styleFrom(
                        backgroundColor: esUsuarioActual
                            ? Colors.grey.shade300
                            : Colors.red,
                        foregroundColor: esUsuarioActual
                            ? Colors.grey.shade600
                            : Colors.white,
                      ),
                      onPressed: esUsuarioActual
                          ? null
                          : () => confirmarEliminar(usuario),
                      icon: const Icon(Icons.delete),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  // =========================================================
  // INTERFAZ PRINCIPAL
  // =========================================================

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(
          mostrarCrudUsuarios ? 'Administrar usuarios' : 'Panel administrador',
        ),
        leading: mostrarCrudUsuarios
            ? IconButton(
                tooltip: 'Regresar',
                icon: const Icon(Icons.arrow_back),
                onPressed: regresarAlMenu,
              )
            : null,
        actions: [
          if (mostrarCrudUsuarios)
            IconButton(
              tooltip: 'Actualizar usuarios',
              onPressed: cargarUsuarios,
              icon: const Icon(Icons.refresh),
            ),
          IconButton(
            tooltip: 'Cerrar sesión',
            onPressed: cerrarSesion,
            icon: const Icon(Icons.logout),
          ),
        ],
      ),
      body: ResponsiveBody(
        maxWidth: 1200,
        child: mostrarCrudUsuarios
            ? construirCrudUsuarios()
            : construirMenuAdministrador(),
      ),
    );
  }
}
