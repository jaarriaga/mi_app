import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../product_share_helper.dart';
import '../sqlhelper.dart';
import 'carrito_page.dart';

class ProductosPage extends StatefulWidget {
  const ProductosPage({super.key});

  @override
  State<ProductosPage> createState() => _ProductosPageState();
}

class _ProductosPageState extends State<ProductosPage> {
  List<Map<String, dynamic>> productos = [];
  List<Map<String, dynamic>> recomendados = [];

  bool cargando = true;

  @override
  void initState() {
    super.initState();

    cargarProductos();
  }

  // =========================================================
  // CARGAR PRODUCTOS
  // =========================================================

  Future<void> cargarProductos() async {
    final datos = await SQLHelper.obtenerProductos();
    final masVendidos = await SQLHelper.obtenerProductosMasVendidos();

    if (!mounted) return;

    setState(() {
      productos = datos;
      recomendados = masVendidos;

      cargando = false;
    });
  }

  // =========================================================
  // AGREGAR AL CARRITO
  // =========================================================

  Future<void> seleccionarCantidad(Map<String, dynamic> producto) async {
    final int stock = producto['stock'] as int;

    if (stock <= 0) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Producto agotado')));

      return;
    }

    final controller = TextEditingController(text: '1');

    final cantidad = await showDialog<int>(
      context: context,

      builder: (dialogContext) {
        return AlertDialog(
          title: const Text('Agregar al carrito'),

          content: Column(
            mainAxisSize: MainAxisSize.min,

            children: [
              Text(producto['nombre'].toString()),

              const SizedBox(height: 15),

              Text('Disponibles: $stock'),

              const SizedBox(height: 15),

              TextField(
                controller: controller,

                keyboardType: TextInputType.number,

                decoration: const InputDecoration(
                  labelText: 'Cantidad',
                  border: OutlineInputBorder(),
                ),
              ),
            ],
          ),

          actions: [
            TextButton(
              onPressed: () {
                Navigator.pop(dialogContext);
              },

              child: const Text('Cancelar'),
            ),

            ElevatedButton(
              onPressed: () {
                final valor = int.tryParse(controller.text.trim());

                if (valor == null || valor <= 0) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text('Ingresa una cantidad válida'),
                    ),
                  );

                  return;
                }

                Navigator.pop(dialogContext, valor);
              },

              child: const Text('Agregar'),
            ),
          ],
        );
      },
    );

    if (cantidad == null) {
      return;
    }

    try {
      await SQLHelper.agregarAlCarrito(
        productoId: producto['id'] as int,
        cantidad: cantidad,
      );

      if (!mounted) return;

      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('${producto['nombre']} agregado al carrito')),
      );
    } catch (e) {
      if (!mounted) return;

      final mensaje = e.toString().replaceFirst('Exception: ', '');

      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(mensaje)));
    }
  }

  // =========================================================
  // INTERFAZ
  // =========================================================

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Productos'),

        actions: [
          IconButton(
            tooltip: 'Mi carrito',

            icon: const Icon(Icons.shopping_cart),

            onPressed: () async {
              await Navigator.push(
                context,
                MaterialPageRoute(builder: (context) => const CarritoPage()),
              );

              await cargarProductos();
            },
          ),
        ],
      ),

      body: ResponsiveBody(
        maxWidth: 1200,
        child: cargando
            ? const Center(child: CircularProgressIndicator())
            : productos.isEmpty
            ? const Center(child: Text('No hay productos disponibles.'))
            : RefreshIndicator(
                onRefresh: cargarProductos,

                child: ListView.builder(
                  padding: const EdgeInsets.all(12),

                  itemCount:
                      productos.length +
                      recomendados.length +
                      (recomendados.isEmpty ? 3 : 2),

                  itemBuilder: (context, index) {
                    if (index == 0) {
                      return Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Text(
                          'Recomendados para ti',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                      );
                    }

                    if (recomendados.isEmpty && index == 1) {
                      return const Padding(
                        padding: EdgeInsets.only(bottom: 16),
                        child: Text(
                          'Todavía no hay productos vendidos para recomendar.',
                        ),
                      );
                    }

                    final indiceListaCompleta =
                        recomendados.length + (recomendados.isEmpty ? 2 : 1);
                    if (index == indiceListaCompleta) {
                      return Padding(
                        padding: const EdgeInsets.only(top: 12, bottom: 12),
                        child: Text(
                          'Todos los productos',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                      );
                    }

                    final producto = index < indiceListaCompleta
                        ? recomendados[index - 1]
                        : productos[index - indiceListaCompleta - 1];

                    final imagen = producto['imagen']?.toString() ?? '';

                    final int stock = producto['stock'] as int;

                    return Card(
                      margin: const EdgeInsets.only(bottom: 15),

                      child: Padding(
                        padding: const EdgeInsets.all(15),

                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,

                          children: [
                            // ===========================
                            // IMAGEN
                            // ===========================

                            Container(
                              width: 100,

                              height: 100,

                              decoration: BoxDecoration(
                                color: Colors.grey[200],
                                borderRadius: BorderRadius.circular(10),
                              ),

                              child: imagen.isEmpty
                                  ? const Icon(Icons.inventory_2, size: 45)
                                  : ClipRRect(
                                      borderRadius: BorderRadius.circular(10),

                                      child: Image.network(
                                        imagen,
                                        webHtmlElementStrategy:
                                            WebHtmlElementStrategy.fallback,

                                        fit: BoxFit.cover,

                                        errorBuilder:
                                            (context, error, stackTrace) {
                                              return const Icon(
                                                Icons.broken_image,
                                                size: 45,
                                              );
                                            },
                                      ),
                                    ),
                            ),

                            const SizedBox(width: 15),

                            // ===========================
                            // INFORMACIÓN
                            // ===========================
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,

                                children: [
                                  Text(
                                    producto['nombre'].toString(),

                                    style: const TextStyle(
                                      fontSize: 18,
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),

                                  const SizedBox(height: 8),

                                  Text(
                                    producto['descripcion']?.toString() ?? '',
                                  ),

                                  const SizedBox(height: 10),

                                  Text(
                                    '\$${producto['precio']} MXN',

                                    style: const TextStyle(
                                      fontSize: 17,

                                      fontWeight: FontWeight.bold,

                                      color: Colors.green,
                                    ),
                                  ),

                                  const SizedBox(height: 5),

                                  Text(
                                    stock > 0
                                        ? 'Disponibles: $stock'
                                        : 'AGOTADO',

                                    style: TextStyle(
                                      color: stock > 0 ? null : Colors.red,

                                      fontWeight: stock > 0
                                          ? FontWeight.normal
                                          : FontWeight.bold,
                                    ),
                                  ),

                                  const SizedBox(height: 10),

                                  ElevatedButton.icon(
                                    onPressed: stock <= 0
                                        ? null
                                        : () {
                                            seleccionarCantidad(producto);
                                          },

                                    icon: const Icon(Icons.add_shopping_cart),

                                    label: const Text('Agregar al carrito'),
                                  ),

                                  Builder(
                                    builder: (buttonContext) => TextButton.icon(
                                      onPressed: () =>
                                          ProductShareHelper.compartir(
                                            buttonContext,
                                            producto,
                                          ),
                                      icon: const Icon(Icons.share_outlined),
                                      label: const Text('Compartir'),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),
      ),
    );
  }
}
