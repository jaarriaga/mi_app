import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../product_share_helper.dart';

import '../sqlhelper.dart';

class ProductosAdminPage extends StatefulWidget {
  const ProductosAdminPage({super.key});

  @override
  State<ProductosAdminPage> createState() => _ProductosAdminPageState();
}

class _ProductosAdminPageState extends State<ProductosAdminPage> {
  // =========================================================
  // LISTA DE PRODUCTOS
  // =========================================================

  List<Map<String, dynamic>> productos = [];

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
    try {
      final datos = await SQLHelper.obtenerProductos();

      if (!mounted) return;

      setState(() {
        productos = datos;
        cargando = false;
      });
    } catch (e) {
      if (!mounted) return;

      setState(() {
        cargando = false;
      });

      mostrarMensaje('No se pudieron cargar los productos');
    }
  }

  // =========================================================
  // MOSTRAR MENSAJES
  // =========================================================

  void mostrarMensaje(String mensaje) {
    if (!mounted) return;

    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(mensaje)));
  }

  // =========================================================
  // MOSTRAR FORMULARIO
  // CREAR O EDITAR PRODUCTO
  // =========================================================

  Future<void> mostrarFormulario({Map<String, dynamic>? producto}) async {
    // =======================================================
    // CONTROLADORES
    // =======================================================

    final nombreController = TextEditingController(
      text: producto?['nombre'] ?? '',
    );

    final descripcionController = TextEditingController(
      text: producto?['descripcion'] ?? '',
    );

    final precioController = TextEditingController(
      text: producto?['precio']?.toString() ?? '',
    );

    final stockController = TextEditingController(
      text: producto?['stock']?.toString() ?? '',
    );

    final imagenController = TextEditingController(
      text: producto?['imagen'] ?? '',
    );

    final bool esEdicion = producto != null;

    // =======================================================
    // ABRIR DIÁLOGO
    // =======================================================

    await showDialog(
      context: context,
      barrierDismissible: false,

      builder: (dialogContext) {
        return AlertDialog(
          title: Text(esEdicion ? 'Editar producto' : 'Agregar producto'),

          // =================================================
          // FORMULARIO
          // =================================================
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,

              children: [
                // ==========================================
                // NOMBRE
                // ==========================================

                TextField(
                  controller: nombreController,

                  decoration: const InputDecoration(
                    labelText: 'Nombre del producto',
                    border: OutlineInputBorder(),
                  ),
                ),

                const SizedBox(height: 15),

                // ==========================================
                // DESCRIPCIÓN
                // ==========================================
                TextField(
                  controller: descripcionController,

                  maxLines: 3,

                  decoration: const InputDecoration(
                    labelText: 'Descripción',
                    border: OutlineInputBorder(),
                  ),
                ),

                const SizedBox(height: 15),

                // ==========================================
                // PRECIO
                // ==========================================
                TextField(
                  controller: precioController,

                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),

                  decoration: const InputDecoration(
                    labelText: 'Precio',

                    prefixText: '\$ ',

                    border: OutlineInputBorder(),
                  ),
                ),

                const SizedBox(height: 15),

                // ==========================================
                // STOCK
                // ==========================================
                TextField(
                  controller: stockController,

                  keyboardType: TextInputType.number,

                  decoration: const InputDecoration(
                    labelText: 'Stock',
                    border: OutlineInputBorder(),
                  ),
                ),

                const SizedBox(height: 15),

                // ==========================================
                // IMAGEN
                // ==========================================
                TextField(
                  controller: imagenController,

                  decoration: const InputDecoration(
                    labelText: 'URL de imagen (opcional)',

                    border: OutlineInputBorder(),
                  ),
                ),
              ],
            ),
          ),

          // =================================================
          // BOTONES
          // =================================================
          actions: [
            // ===============================================
            // CANCELAR
            // ===============================================

            TextButton(
              onPressed: () {
                Navigator.pop(dialogContext);
              },

              child: const Text('Cancelar'),
            ),

            // ===============================================
            // GUARDAR / ACTUALIZAR
            // ===============================================
            ElevatedButton(
              onPressed: () async {
                // ===========================================
                // OBTENER VALORES
                // ===========================================

                final nombre = nombreController.text.trim();

                final descripcion = descripcionController.text.trim();

                final precio = double.tryParse(precioController.text.trim());

                final stock = int.tryParse(stockController.text.trim());

                final imagen = imagenController.text.trim();

                // ===========================================
                // VALIDAR NOMBRE
                // ===========================================

                if (nombre.isEmpty) {
                  mostrarMensaje('El nombre es obligatorio');

                  return;
                }

                // ===========================================
                // VALIDAR PRECIO
                // ===========================================

                if (precio == null || precio < 0) {
                  mostrarMensaje('Ingresa un precio válido');

                  return;
                }

                // ===========================================
                // VALIDAR STOCK
                // ===========================================

                if (stock == null || stock < 0) {
                  mostrarMensaje('Ingresa un stock válido');

                  return;
                }

                try {
                  // =========================================
                  // EDITAR PRODUCTO
                  // =========================================

                  if (esEdicion) {
                    await SQLHelper.actualizarProducto(
                      id: producto['id'] as int,

                      nombre: nombre,

                      descripcion: descripcion,

                      precio: precio,

                      stock: stock,

                      imagen: imagen,
                    );
                  }
                  // =========================================
                  // CREAR PRODUCTO
                  // =========================================
                  else {
                    await SQLHelper.crearProducto(
                      nombre: nombre,

                      descripcion: descripcion,

                      precio: precio,

                      stock: stock,

                      imagen: imagen,
                    );
                  }

                  if (!mounted) return;

                  // =========================================
                  // CERRAR DIÁLOGO
                  // =========================================

                  if (!dialogContext.mounted) return;
                  Navigator.pop(dialogContext);

                  // =========================================
                  // RECARGAR PRODUCTOS
                  // =========================================

                  await cargarProductos();

                  if (!mounted) return;

                  // =========================================
                  // MENSAJE
                  // =========================================

                  mostrarMensaje(
                    esEdicion
                        ? 'Producto actualizado correctamente'
                        : 'Producto agregado correctamente',
                  );
                } catch (e) {
                  if (!mounted) return;

                  mostrarMensaje('No se pudo guardar el producto');
                }
              },

              child: Text(esEdicion ? 'Actualizar' : 'Guardar'),
            ),
          ],
        );
      },
    );

    // =======================================================
    // IMPORTANTE:
    //
    // NO hacemos:
    //
    // nombreController.dispose();
    // descripcionController.dispose();
    // precioController.dispose();
    // stockController.dispose();
    // imagenController.dispose();
    //
    // porque eso estaba provocando:
    //
    // "A TextEditingController was used after being disposed"
    //
    // =======================================================
  }

  // =========================================================
  // CONFIRMAR ELIMINACIÓN
  // =========================================================

  Future<void> confirmarEliminar(Map<String, dynamic> producto) async {
    final String nombre = producto['nombre']?.toString() ?? '';

    final confirmar = await showDialog<bool>(
      context: context,

      barrierDismissible: false,

      builder: (dialogContext) {
        return AlertDialog(
          title: const Text('Eliminar producto'),

          content: Text(
            '¿Estás seguro de que deseas eliminar '
            '"$nombre"?\n\n'
            'Esta acción no se puede deshacer.',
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

    // =======================================================
    // EL USUARIO CANCELÓ
    // =======================================================

    if (confirmar != true) {
      return;
    }

    try {
      final resultado = await SQLHelper.eliminarProducto(producto['id'] as int);

      if (!mounted) return;

      if (resultado == 0) {
        mostrarMensaje('No se pudo eliminar el producto');

        return;
      }

      // =====================================================
      // ACTUALIZAR LISTA
      // =====================================================

      await cargarProductos();

      if (!mounted) return;

      mostrarMensaje('Producto eliminado correctamente');
    } catch (e) {
      if (!mounted) return;

      mostrarMensaje('No se pudo eliminar el producto');
    }
  }

  // =========================================================
  // INTERFAZ
  // =========================================================

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      // =====================================================
      // APPBAR
      // =====================================================

      appBar: AppBar(
        title: const Text('Administrar productos'),

        actions: [
          // ===============================================
          // ACTUALIZAR
          // ===============================================

          IconButton(
            tooltip: 'Actualizar productos',
            onPressed: cargarProductos,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),

      // =====================================================
      // BOTÓN AGREGAR
      // =====================================================
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () {
          mostrarFormulario();
        },

        icon: const Icon(Icons.add),

        label: const Text('Agregar producto'),
      ),

      // =====================================================
      // CUERPO
      // =====================================================
      body: ResponsiveBody(
        maxWidth: 1200,
        child: cargando
            // =================================================
            // CARGANDO
            // =================================================
            ? const Center(child: CircularProgressIndicator())
            // =================================================
            // SIN PRODUCTOS
            // =================================================
            : productos.isEmpty
            ? RefreshIndicator(
                onRefresh: cargarProductos,

                child: ListView(
                  physics: const AlwaysScrollableScrollPhysics(),

                  children: const [
                    SizedBox(height: 250),

                    Center(child: Text('No hay productos registrados.')),
                  ],
                ),
              )
            // =============================================
            // LISTA DE PRODUCTOS
            // =============================================
            : RefreshIndicator(
                onRefresh: cargarProductos,

                child: ListView.builder(
                  padding: const EdgeInsets.all(12),

                  itemCount: productos.length,

                  itemBuilder: (context, index) {
                    final producto = productos[index];

                    final String nombre = producto['nombre']?.toString() ?? '';

                    final String descripcion =
                        producto['descripcion']?.toString() ?? '';

                    final String imagen = producto['imagen']?.toString() ?? '';

                    final dynamic precio = producto['precio'];

                    final dynamic stock = producto['stock'];

                    return Card(
                      margin: const EdgeInsets.only(bottom: 12),

                      child: Padding(
                        padding: const EdgeInsets.all(12),

                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.center,

                          children: [
                            // ===========================
                            // IMAGEN
                            // ===========================

                            Container(
                              width: 80,

                              height: 80,

                              decoration: BoxDecoration(
                                color: Colors.grey[200],
                                borderRadius: BorderRadius.circular(10),
                              ),

                              child: imagen.isEmpty
                                  // =================
                                  // SIN IMAGEN
                                  // =================
                                  ? const Icon(Icons.inventory_2, size: 40)
                                  // =================
                                  // CON IMAGEN
                                  // =================
                                  : ClipRRect(
                                      borderRadius: BorderRadius.circular(10),

                                      child: Image.network(
                                        imagen,
                                        webHtmlElementStrategy:
                                            WebHtmlElementStrategy.fallback,

                                        width: 80,

                                        height: 80,

                                        fit: BoxFit.cover,

                                        errorBuilder:
                                            (context, error, stackTrace) {
                                              return const Icon(
                                                Icons.broken_image,
                                                size: 40,
                                                color: Colors.red,
                                              );
                                            },
                                      ),
                                    ),
                            ),

                            const SizedBox(width: 15),

                            // ===========================
                            // DATOS DEL PRODUCTO
                            // ===========================
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,

                                children: [
                                  // =====================
                                  // NOMBRE
                                  // =====================

                                  Text(
                                    nombre,
                                    style: const TextStyle(
                                      fontSize: 18,
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),

                                  // =====================
                                  // DESCRIPCIÓN
                                  // =====================
                                  if (descripcion.isNotEmpty)
                                    Padding(
                                      padding: const EdgeInsets.only(top: 5),
                                      child: Text(descripcion),
                                    ),

                                  const SizedBox(height: 8),

                                  // =====================
                                  // PRECIO
                                  // =====================
                                  Text(
                                    '\$$precio MXN',

                                    style: const TextStyle(
                                      fontSize: 16,

                                      fontWeight: FontWeight.bold,

                                      color: Colors.green,
                                    ),
                                  ),

                                  const SizedBox(height: 4),

                                  // =====================
                                  // STOCK
                                  // =====================
                                  Text('Stock: $stock'),
                                ],
                              ),
                            ),

                            // ===========================
                            // BOTONES
                            // ===========================
                            Column(
                              mainAxisSize: MainAxisSize.min,

                              children: [
                                Builder(
                                  builder: (buttonContext) => IconButton(
                                    tooltip: 'Compartir producto',
                                    icon: const Icon(Icons.share_outlined),
                                    onPressed: () =>
                                        ProductShareHelper.compartir(
                                          buttonContext,
                                          producto,
                                        ),
                                  ),
                                ),

                                const SizedBox(height: 5),

                                // =======================
                                // EDITAR
                                // =======================
                                IconButton(
                                  tooltip: 'Editar producto',

                                  style: IconButton.styleFrom(
                                    backgroundColor: Colors.orange,

                                    foregroundColor: Colors.white,
                                  ),

                                  icon: const Icon(Icons.edit),

                                  onPressed: () {
                                    mostrarFormulario(producto: producto);
                                  },
                                ),

                                const SizedBox(height: 5),

                                // =======================
                                // ELIMINAR
                                // =======================
                                IconButton(
                                  tooltip: 'Eliminar producto',

                                  style: IconButton.styleFrom(
                                    backgroundColor: Colors.red,
                                    foregroundColor: Colors.white,
                                  ),

                                  icon: const Icon(Icons.delete),

                                  onPressed: () {
                                    confirmarEliminar(producto);
                                  },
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
    );
  }
}
