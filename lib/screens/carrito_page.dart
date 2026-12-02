import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';

import 'pagar_finalizar_page.dart';

class CarritoPage extends StatefulWidget {
  const CarritoPage({super.key});

  @override
  State<CarritoPage> createState() => _CarritoPageState();
}

class _CarritoPageState extends State<CarritoPage> {
  // =========================================================
  // CARRITO
  // =========================================================

  List<Map<String, dynamic>> carrito = [];

  bool cargando = true;

  @override
  void initState() {
    super.initState();

    cargarCarrito();
  }

  // =========================================================
  // CARGAR CARRITO
  // =========================================================

  Future<void> cargarCarrito() async {
    try {
      final datos = await SQLHelper.obtenerCarrito();

      if (!mounted) return;

      setState(() {
        carrito = datos;
        cargando = false;
      });
    } catch (e) {
      if (!mounted) return;

      setState(() {
        cargando = false;
      });

      mostrarMensaje('No se pudo cargar el carrito');
    }
  }

  // =========================================================
  // CALCULAR TOTAL
  // =========================================================

  double calcularTotal() {
    double total = 0;

    for (final item in carrito) {
      total += (item['subtotal'] as num).toDouble();
    }

    return total;
  }

  // =========================================================
  // CAMBIAR CANTIDAD
  // =========================================================

  Future<void> cambiarCantidad(
    Map<String, dynamic> item,
    int nuevaCantidad,
  ) async {
    try {
      await SQLHelper.actualizarCantidadCarrito(
        carritoId: item['carrito_id'] as int,
        nuevaCantidad: nuevaCantidad,
      );

      await cargarCarrito();
    } catch (e) {
      if (!mounted) return;

      final mensaje = e.toString().replaceFirst('Exception: ', '');

      mostrarMensaje(mensaje);
    }
  }

  // =========================================================
  // ELIMINAR PRODUCTO
  // =========================================================

  Future<void> eliminarProducto(Map<String, dynamic> item) async {
    final confirmar = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) {
        return AlertDialog(
          title: const Text('Eliminar producto'),

          content: Text(
            '¿Deseas eliminar '
            '"${item['nombre']}" '
            'del carrito?',
          ),

          actions: [
            // ===============================================
            // CANCELAR
            // ===============================================

            TextButton(
              onPressed: () {
                Navigator.pop(dialogContext, false);
              },
              child: const Text('Cancelar'),
            ),

            // ===============================================
            // ELIMINAR
            // ===============================================
            ElevatedButton.icon(
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.red,
                foregroundColor: Colors.white,
              ),
              onPressed: () {
                Navigator.pop(dialogContext, true);
              },
              icon: const Icon(Icons.delete),
              label: const Text('Eliminar'),
            ),
          ],
        );
      },
    );

    if (confirmar != true) {
      return;
    }

    try {
      await SQLHelper.eliminarProductoDelCarrito(item['carrito_id'] as int);

      await cargarCarrito();

      if (!mounted) return;

      mostrarMensaje('Producto eliminado del carrito');
    } catch (e) {
      if (!mounted) return;

      mostrarMensaje('No se pudo eliminar el producto');
    }
  }

  // =========================================================
  // CONTINUAR CON LA COMPRA
  // =========================================================
  //
  // IMPORTANTE:
  //
  // Aquí YA NO creamos el pedido.
  //
  // Abrimos PagarFinalizarPage.
  //
  // Esa pantalla:
  //
  // 1. obtendrá automáticamente la ubicación
  // 2. seleccionará pago
  // 3. procesará pago
  // 4. creará el pedido
  // 5. restará stock
  // 6. vaciará carrito
  //
  // =========================================================

  Future<void> continuarCompra() async {
    if (carrito.isEmpty) {
      mostrarMensaje('Tu carrito está vacío');

      return;
    }

    final pedidoRealizado = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (context) => const PagarFinalizarPage()),
    );

    if (!mounted) return;

    // =======================================================
    // SI EL PEDIDO SE REALIZÓ
    // =======================================================

    if (pedidoRealizado == true) {
      await cargarCarrito();

      if (!mounted) return;

      mostrarMensaje('Compra realizada correctamente');
    }
  }

  // =========================================================
  // MENSAJES
  // =========================================================

  void mostrarMensaje(String mensaje) {
    if (!mounted) return;

    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(mensaje)));
  }

  // =========================================================
  // INTERFAZ
  // =========================================================

  @override
  Widget build(BuildContext context) {
    final total = calcularTotal();

    return Scaffold(
      // =====================================================
      // APPBAR
      // =====================================================

      appBar: AppBar(
        title: const Text('Mi carrito'),

        actions: [
          IconButton(
            tooltip: 'Actualizar carrito',
            onPressed: cargarCarrito,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),

      // =====================================================
      // BODY
      // =====================================================
      body: ResponsiveBody(
        maxWidth: 1200,
        child: cargando
            // =================================================
            // CARGANDO
            // =================================================
            ? const Center(child: CircularProgressIndicator())
            // =================================================
            // CARRITO VACÍO
            // =================================================
            : carrito.isEmpty
            ? RefreshIndicator(
                onRefresh: cargarCarrito,

                child: ListView(
                  physics: const AlwaysScrollableScrollPhysics(),

                  children: const [
                    SizedBox(height: 250),

                    Icon(Icons.shopping_cart_outlined, size: 70),

                    SizedBox(height: 15),

                    Center(
                      child: Text(
                        'Tu carrito está vacío',
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ),
                  ],
                ),
              )
            // =================================================
            // CARRITO CON PRODUCTOS
            // =================================================
            : Column(
                children: [
                  // ===========================================
                  // LISTA PRODUCTOS
                  // ===========================================

                  Expanded(
                    child: RefreshIndicator(
                      onRefresh: cargarCarrito,

                      child: ListView.builder(
                        padding: const EdgeInsets.all(12),

                        itemCount: carrito.length,

                        itemBuilder: (context, index) {
                          final item = carrito[index];

                          final int cantidad = item['cantidad'] as int;

                          final int stock = item['stock'] as int;

                          final double precio = (item['precio'] as num)
                              .toDouble();

                          final double subtotal = (item['subtotal'] as num)
                              .toDouble();

                          final String imagen =
                              item['imagen']?.toString() ?? '';

                          return Card(
                            margin: const EdgeInsets.only(bottom: 12),

                            child: Padding(
                              padding: const EdgeInsets.all(12),

                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,

                                children: [
                                  // =================================
                                  // PRODUCTO
                                  // =================================

                                  Row(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,

                                    children: [
                                      // =============================
                                      // IMAGEN
                                      // =============================

                                      Container(
                                        width: 80,
                                        height: 80,

                                        decoration: BoxDecoration(
                                          color: Colors.grey[200],

                                          borderRadius: BorderRadius.circular(
                                            10,
                                          ),
                                        ),

                                        child: imagen.isEmpty
                                            ? const Icon(
                                                Icons.inventory_2,
                                                size: 40,
                                              )
                                            : ClipRRect(
                                                borderRadius:
                                                    BorderRadius.circular(10),
                                                child: Image.network(
                                                  imagen,
                                                  webHtmlElementStrategy:
                                                      WebHtmlElementStrategy
                                                          .fallback,
                                                  fit: BoxFit.cover,
                                                  errorBuilder:
                                                      (
                                                        context,
                                                        error,
                                                        stackTrace,
                                                      ) {
                                                        return const Icon(
                                                          Icons.broken_image,
                                                          size: 40,
                                                        );
                                                      },
                                                ),
                                              ),
                                      ),

                                      const SizedBox(width: 15),

                                      // =============================
                                      // INFORMACIÓN
                                      // =============================
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,

                                          children: [
                                            Text(
                                              item['nombre'].toString(),

                                              style: const TextStyle(
                                                fontSize: 18,
                                                fontWeight: FontWeight.bold,
                                              ),
                                            ),

                                            const SizedBox(height: 5),

                                            Text(
                                              '\$${precio.toStringAsFixed(2)} MXN',
                                            ),

                                            const SizedBox(height: 3),

                                            Text('Stock disponible: $stock'),
                                          ],
                                        ),
                                      ),

                                      // =============================
                                      // ELIMINAR
                                      // =============================
                                      IconButton(
                                        tooltip: 'Eliminar',

                                        onPressed: () {
                                          eliminarProducto(item);
                                        },

                                        icon: const Icon(
                                          Icons.delete,
                                          color: Colors.red,
                                        ),
                                      ),
                                    ],
                                  ),

                                  const SizedBox(height: 15),

                                  // =================================
                                  // CANTIDAD
                                  // =================================
                                  Row(
                                    children: [
                                      // =============================
                                      // RESTAR
                                      // =============================

                                      IconButton(
                                        tooltip: 'Disminuir cantidad',

                                        onPressed: () {
                                          cambiarCantidad(item, cantidad - 1);
                                        },

                                        icon: const Icon(Icons.remove),
                                      ),

                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 12,
                                          vertical: 5,
                                        ),

                                        decoration: BoxDecoration(
                                          border: Border.all(
                                            color: Colors.grey,
                                          ),

                                          borderRadius: BorderRadius.circular(
                                            8,
                                          ),
                                        ),

                                        child: Text(
                                          cantidad.toString(),

                                          style: const TextStyle(
                                            fontSize: 18,
                                            fontWeight: FontWeight.bold,
                                          ),
                                        ),
                                      ),

                                      // =============================
                                      // AUMENTAR
                                      // =============================
                                      IconButton(
                                        tooltip: 'Aumentar cantidad',

                                        onPressed: cantidad >= stock
                                            ? null
                                            : () {
                                                cambiarCantidad(
                                                  item,
                                                  cantidad + 1,
                                                );
                                              },

                                        icon: const Icon(Icons.add),
                                      ),

                                      const Spacer(),

                                      // =============================
                                      // SUBTOTAL
                                      // =============================
                                      Text(
                                        'Subtotal: '
                                        '\$${subtotal.toStringAsFixed(2)} MXN',

                                        style: const TextStyle(
                                          fontWeight: FontWeight.bold,
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                  ),

                  // ===========================================
                  // PARTE INFERIOR
                  // ===========================================
                  SafeArea(
                    top: false,

                    child: Container(
                      padding: const EdgeInsets.all(20),

                      child: Column(
                        children: [
                          // =================================
                          // TOTAL
                          // =================================

                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,

                            children: [
                              const Text(
                                'Total:',
                                style: TextStyle(
                                  fontSize: 22,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),

                              Text(
                                '\$${total.toStringAsFixed(2)} MXN',

                                style: const TextStyle(
                                  fontSize: 22,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            ],
                          ),

                          const SizedBox(height: 15),

                          // =================================
                          // CONTINUAR
                          // =================================
                          SizedBox(
                            width: double.infinity,

                            child: ElevatedButton.icon(
                              onPressed: continuarCompra,

                              icon: const Icon(Icons.arrow_forward),

                              label: const Text('Continuar con la compra'),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
      ),
    );
  }
}
