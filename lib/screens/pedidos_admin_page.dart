import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';
import 'mapa_pedido_page.dart';

class PedidosAdminPage extends StatefulWidget {
  const PedidosAdminPage({super.key});

  @override
  State<PedidosAdminPage> createState() => _PedidosAdminPageState();
}

class _PedidosAdminPageState extends State<PedidosAdminPage> {
  List<Map<String, dynamic>> pedidos = [];
  bool cargando = true;

  String textoDireccion(Map<String, dynamic> pedido) {
    String dato(String campo) => pedido[campo]?.toString().trim() ?? '';
    final calle = [
      dato('direccion_calle'),
      dato('direccion_numero_exterior'),
    ].where((parte) => parte.isNotEmpty).join(' ');
    final interior = dato('direccion_numero_interior');
    final lineaCalle = interior.isEmpty
        ? calle
        : '$calle Int. $interior'.trim();
    final localidad = [
      dato('direccion_ciudad'),
      dato('direccion_estado'),
    ].where((parte) => parte.isNotEmpty).join(', ');
    final partes = [
      lineaCalle,
      dato('direccion_colonia'),
      dato('direccion_codigo_postal'),
      localidad,
    ].where((parte) => parte.isNotEmpty).toList();
    return partes.isEmpty
        ? 'Dirección descriptiva no disponible'
        : partes.join('\n');
  }

  @override
  void initState() {
    super.initState();
    cargarPedidos();
  }

  Future<void> cargarPedidos() async {
    if (mounted) {
      setState(() {
        cargando = true;
      });
    }

    try {
      final datos = await SQLHelper.obtenerTodosPedidosAdmin();

      if (!mounted) return;

      setState(() {
        pedidos = datos;
      });
    } catch (e) {
      if (!mounted) return;
      mostrarMensaje(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) {
        setState(() {
          cargando = false;
        });
      }
    }
  }

  Color colorEstado(String estado) {
    switch (estado) {
      case 'Atendido':
        return Colors.green;
      case 'Pendiente':
        return Colors.orange;
      default:
        return Colors.grey;
    }
  }

  Future<void> cambiarEstado(Map<String, dynamic> pedido) async {
    final estadoActual = pedido['estado']?.toString() ?? 'Pendiente';

    final nuevoEstado = await showDialog<String>(
      context: context,
      builder: (dialogContext) {
        return SimpleDialog(
          title: Text('Estado del pedido #${pedido['id']}'),
          children: [
            SimpleDialogOption(
              onPressed: () => Navigator.pop(dialogContext, 'Pendiente'),
              child: const ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(Icons.schedule, color: Colors.orange),
                title: Text('Pendiente'),
                subtitle: Text('El pedido todavía no ha sido atendido.'),
              ),
            ),
            SimpleDialogOption(
              onPressed: () => Navigator.pop(dialogContext, 'Atendido'),
              child: const ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(Icons.check_circle, color: Colors.green),
                title: Text('Atendido'),
                subtitle: Text(
                  'El pedido fue recibido por administración y se prepara su entrega.',
                ),
              ),
            ),
          ],
        );
      },
    );

    if (nuevoEstado == null || nuevoEstado == estadoActual) {
      return;
    }

    if (!mounted) return;

    final confirmar = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) {
        return AlertDialog(
          title: const Text('Confirmar cambio de estado'),
          content: Text(
            '¿Deseas cambiar el pedido #${pedido['id']} de '
            '"$estadoActual" a "$nuevoEstado"?',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: const Text('Cancelar'),
            ),
            ElevatedButton(
              onPressed: () => Navigator.pop(dialogContext, true),
              child: const Text('Confirmar'),
            ),
          ],
        );
      },
    );

    if (confirmar != true) return;

    try {
      await SQLHelper.actualizarEstadoPedidoAdmin(
        pedidoId: pedido['id'] as int,
        nuevoEstado: nuevoEstado,
      );

      await cargarPedidos();

      if (!mounted) return;
      mostrarMensaje('Estado actualizado a $nuevoEstado');
    } catch (e) {
      if (!mounted) return;
      mostrarMensaje(e.toString().replaceFirst('Exception: ', ''));
    }
  }

  Future<void> mostrarDetalle(Map<String, dynamic> pedido) async {
    try {
      final detalle = await SQLHelper.obtenerDetallePedidoAdmin(
        pedido['id'] as int,
      );

      if (!mounted) return;

      final double? latitud = (pedido['direccion_latitud'] as num?)?.toDouble();
      final double? longitud = (pedido['direccion_longitud'] as num?)
          ?.toDouble();

      await showDialog(
        context: context,
        builder: (dialogContext) {
          return AlertDialog(
            title: Text('Pedido #${pedido['id']}'),
            content: SizedBox(
              width: double.maxFinite,
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Cliente',
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const Divider(),
                    Text(
                      pedido['nombre_usuario']?.toString() ?? '-',
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                    Text(pedido['correo_usuario']?.toString() ?? '-'),

                    const SizedBox(height: 18),
                    const Text(
                      'Estado',
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const Divider(),
                    Chip(
                      label: Text(pedido['estado'].toString()),
                      side: BorderSide.none,
                      backgroundColor: colorEstado(pedido['estado'].toString())
                          .withValues(alpha: 0.18),
                    ),

                    const SizedBox(height: 18),
                    const Text(
                      'Productos',
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const Divider(),

                    if (detalle.isEmpty)
                      const Text('No hay productos en este pedido.')
                    else
                      ...detalle.map(
                        (item) => ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(item['nombre_producto'].toString()),
                          subtitle: Text(
                            'Cantidad: ${item['cantidad']}\n'
                            'Precio unitario: '
                            '\$${(item['precio_unitario'] as num).toDouble().toStringAsFixed(2)} MXN',
                          ),
                          trailing: Text(
                            '\$${(item['subtotal'] as num).toDouble().toStringAsFixed(2)}',
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                        ),
                      ),

                    const SizedBox(height: 18),
                    const Text(
                      'Dirección de entrega',
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const Divider(),
                    if ((pedido['direccion_nombre_receptor']
                            ?.toString()
                            .trim()
                            .isNotEmpty ??
                        false))
                      Text(
                        pedido['direccion_nombre_receptor'].toString(),
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                    if ((pedido['direccion_telefono']
                            ?.toString()
                            .trim()
                            .isNotEmpty ??
                        false))
                      Text('Teléfono: ${pedido['direccion_telefono']}'),
                    const SizedBox(height: 6),
                    Text(textoDireccion(pedido)),

                    if ((pedido['direccion_referencias']
                            ?.toString()
                            .trim()
                            .isNotEmpty ??
                        false)) ...[
                      const SizedBox(height: 6),
                      Text('Referencias: ${pedido['direccion_referencias']}'),
                    ],

                    if ((pedido['direccion_indicaciones']
                            ?.toString()
                            .trim()
                            .isNotEmpty ??
                        false)) ...[
                      const SizedBox(height: 6),
                      Text('Indicaciones: ${pedido['direccion_indicaciones']}'),
                    ],

                    if (latitud != null && longitud != null) ...[
                      const SizedBox(height: 12),
                      Text(
                        'Ubicación: ${latitud.toStringAsFixed(6)}, ${longitud.toStringAsFixed(6)}',
                      ),
                      OutlinedButton.icon(
                        onPressed: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (context) => MapaPedidoPage(
                                latitud: latitud,
                                longitud: longitud,
                                direccion: textoDireccion(pedido),
                              ),
                            ),
                          );
                        },
                        icon: const Icon(Icons.map),
                        label: const Text('Ver ubicación en mapa'),
                      ),
                    ],

                    const SizedBox(height: 18),
                    Text('Método de pago: ${pedido['metodo_pago'] ?? '-'}'),
                    if ((pedido['estado_pago']?.toString().isNotEmpty ?? false))
                      Text('Estado del pago: ${pedido['estado_pago']}'),
                    if ((pedido['paypal_order_id']?.toString().isNotEmpty ??
                        false))
                      SelectableText(
                        'ID de orden PayPal: ${pedido['paypal_order_id']}',
                      ),
                    if ((pedido['paypal_capture_id']?.toString().isNotEmpty ??
                        false))
                      SelectableText(
                        'ID de captura: ${pedido['paypal_capture_id']}',
                      ),
                    const SizedBox(height: 8),
                    Text(
                      'Total: '
                      '\$${(pedido['total'] as num).toDouble().toStringAsFixed(2)} MXN',
                      style: const TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text('Fecha: ${pedido['createdAT'] ?? ''}'),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: const Text('Cerrar'),
              ),
            ],
          );
        },
      );
    } catch (e) {
      if (!mounted) return;
      mostrarMensaje(e.toString().replaceFirst('Exception: ', ''));
    }
  }

  void mostrarMensaje(String mensaje) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(mensaje)));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Administrar pedidos'),
        actions: [
          IconButton(
            tooltip: 'Actualizar pedidos',
            onPressed: cargarPedidos,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: ResponsiveBody(
        maxWidth: 1200,
        child: cargando
            ? const Center(child: CircularProgressIndicator())
            : pedidos.isEmpty
            ? RefreshIndicator(
                onRefresh: cargarPedidos,
                child: ListView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  children: const [
                    SizedBox(height: 250),
                    Icon(Icons.receipt_long, size: 70),
                    SizedBox(height: 15),
                    Center(
                      child: Text(
                        'No hay pedidos registrados',
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ),
                  ],
                ),
              )
            : RefreshIndicator(
                onRefresh: cargarPedidos,
                child: ListView.builder(
                  padding: const EdgeInsets.all(12),
                  itemCount: pedidos.length,
                  itemBuilder: (context, index) {
                    final pedido = pedidos[index];
                    final estado = pedido['estado']?.toString() ?? '-';

                    return Card(
                      margin: const EdgeInsets.only(bottom: 12),
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                const CircleAvatar(
                                  child: Icon(Icons.receipt_long),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'Pedido #${pedido['id']}',
                                        style: const TextStyle(
                                          fontSize: 18,
                                          fontWeight: FontWeight.bold,
                                        ),
                                      ),
                                      Text(
                                        pedido['nombre_usuario']?.toString() ??
                                            '-',
                                      ),
                                      Text(
                                        pedido['correo_usuario']?.toString() ??
                                            '-',
                                      ),
                                    ],
                                  ),
                                ),
                                Chip(
                                  label: Text(estado),
                                  side: BorderSide.none,
                                  backgroundColor: colorEstado(estado)
                                      .withValues(alpha: 0.18),
                                ),
                              ],
                            ),
                            const SizedBox(height: 12),
                            Text(
                              'Total: '
                              '\$${(pedido['total'] as num).toDouble().toStringAsFixed(2)} MXN',
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            Text('Fecha: ${pedido['createdAT'] ?? ''}'),
                            const SizedBox(height: 12),
                            Row(
                              children: [
                                Expanded(
                                  child: OutlinedButton.icon(
                                    onPressed: () => mostrarDetalle(pedido),
                                    icon: const Icon(Icons.visibility),
                                    label: const Text('Ver detalle'),
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: ElevatedButton.icon(
                                    onPressed: () => cambiarEstado(pedido),
                                    icon: const Icon(Icons.edit_note),
                                    label: const Text('Cambiar estado'),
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
    );
  }
}
