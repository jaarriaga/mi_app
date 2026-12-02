import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';
import '../theme_controller.dart';

import 'carrito_page.dart';
import 'login_page.dart';
import 'mi_perfil_page.dart';
import 'pedidos_page.dart';
import 'productos_page.dart';
import 'servicios_page.dart';
import 'pedidos_digitales_page.dart';

class UsuarioPage extends StatelessWidget {
  const UsuarioPage({super.key});

  // =========================================================
  // CERRAR SESIÓN
  // =========================================================

  void cerrarSesion(BuildContext context) {
    SQLHelper.cerrarSesion();
    ThemeController.cerrarSesion();

    Navigator.pushAndRemoveUntil(
      context,
      MaterialPageRoute(builder: (context) => const LoginPage()),
      (route) => false,
    );
  }

  // =========================================================
  // INTERFAZ
  // =========================================================

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Usuario'),
        automaticallyImplyLeading: false,
      ),

      body: ResponsiveBody(
        maxWidth: 1200,
        child: Padding(
          padding: const EdgeInsets.all(20),

          child: AdaptiveMenu(
            children: [
              const Icon(Icons.store, size: 80),

              const SizedBox(height: 20),

              const Text(
                'Sesión de usuario iniciada',
                style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
              ),

              const SizedBox(height: 40),

              // =================================================
              // PRODUCTOS
              // =================================================
              SizedBox(
                width: double.infinity,

                child: ElevatedButton.icon(
                  icon: const Icon(Icons.shopping_bag),

                  label: const Text('Ver productos'),

                  onPressed: () {
                    Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (context) => const ProductosPage(),
                      ),
                    );
                  },
                ),
              ),

              const SizedBox(height: 15),

              // =================================================
              // SERVICIOS
              // =================================================
              SizedBox(
                width: double.infinity,
                child: ElevatedButton.icon(
                  icon: const Icon(Icons.miscellaneous_services),
                  label: const Text('Servicios'),
                  onPressed: () {
                    Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (context) => const ServiciosPage(),
                      ),
                    );
                  },
                ),
              ),
              const SizedBox(height: 15),

              ElevatedButton.icon(
                icon: const Icon(Icons.phone_android),
                label: const Text('Compras digitales'),
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) => const PedidosDigitalesPage(),
                  ),
                ),
              ),
              const SizedBox(height: 15),

              // =================================================
              // CARRITO
              // =================================================
              SizedBox(
                width: double.infinity,

                child: ElevatedButton.icon(
                  icon: const Icon(Icons.shopping_cart),

                  label: const Text('Mi carrito'),

                  onPressed: () {
                    Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (context) => const CarritoPage(),
                      ),
                    );
                  },
                ),
              ),

              const SizedBox(height: 15),

              // =================================================
              // PEDIDOS
              // =================================================
              SizedBox(
                width: double.infinity,

                child: ElevatedButton.icon(
                  icon: const Icon(Icons.receipt_long),

                  label: const Text('Mis pedidos'),

                  onPressed: () {
                    Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (context) => const PedidosPage(),
                      ),
                    );
                  },
                ),
              ),

              const SizedBox(height: 15),

              // =================================================
              // MI PERFIL
              // =================================================
              SizedBox(
                width: double.infinity,

                child: ElevatedButton.icon(
                  icon: const Icon(Icons.person),

                  label: const Text('Mi perfil'),

                  onPressed: () {
                    Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (context) => const MiPerfilPage(),
                      ),
                    );
                  },
                ),
              ),

              const SizedBox(height: 30),

              // =================================================
              // CERRAR SESIÓN
              // =================================================
              SizedBox(
                width: double.infinity,

                child: ElevatedButton.icon(
                  icon: const Icon(Icons.logout),

                  label: const Text('Cerrar sesión'),

                  onPressed: () {
                    cerrarSesion(context);
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
