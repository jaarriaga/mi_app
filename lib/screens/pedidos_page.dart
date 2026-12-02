import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';

class PedidosPage extends StatefulWidget {
  const PedidosPage({super.key});

  @override
  State<PedidosPage> createState() => _PedidosPageState();
}

class _PedidosPageState extends State<PedidosPage> {
  List<Map<String, dynamic>> pedidos = [];
  bool cargando = true;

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
      final datos = await SQLHelper.obtenerPedidos();

      if (!mounted) return;

      setState(() {
        pedidos = datos;
      });
    } catch (e) {
      if (!mounted) return;
      mostrarMensaje('No se pudieron cargar tus pedidos');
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

  String textoEstado(String estado) {
    if (estado == 'Atendido') {
      return 'Tu pedido fue atendido y se está preparando su entrega.';
    }

    if (estado == 'Pendiente') {
      return 'Tu pedido fue recibido y está pendiente de ser atendido.';
    }

    return 'Estado actual: $estado';
  }

  Future<void> mostrarDetalle(Map<String, dynamic> pedido) async {
    try {
      final detalle = await SQLHelper.obtenerDetallePedido(pedido['id'] as int);

      if (!mounted) return;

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
                    Row(
                      children: [
                        const Text(
                          'Estado: ',
                          style: TextStyle(fontWeight: FontWeight.bold),
                        ),
                        Chip(
                          label: Text(pedido['estado'].toString()),
                          side: BorderSide.none,
                          backgroundColor: colorEstado(
                            pedido['estado'].toString(),
                          ).withValues(alpha: 0.18),
                        ),
                      ],
                    ),
                    Text(textoEstado(pedido['estado'].toString())),

                    const SizedBox(height: 20),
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

                    const SizedBox(height: 15),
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
                    Text(
                      [
                            pedido['direccion_calle']?.toString().trim(),
                            pedido['direccion_numero_exterior']
                                ?.toString()
                                .trim(),
                          ]
                          .where((parte) => parte != null && parte.isNotEmpty)
                          .join(' '),
                    ),
                    Text(
                      [
                            pedido['direccion_colonia']?.toString().trim(),
                            pedido['direccion_ciudad']?.toString().trim(),
                            pedido['direccion_estado']?.toString().trim(),
                          ]
                          .where((parte) => parte != null && parte.isNotEmpty)
                          .join(', '),
                    ),
                    if ((pedido['direccion_codigo_postal']
                            ?.toString()
                            .trim()
                            .isNotEmpty ??
                        false))
                      Text('CP ${pedido['direccion_codigo_postal']}'),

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

                    const SizedBox(height: 15),
                    Text(
                      'Método de pago: '
                      '${pedido['metodo_pago']?.toString() ?? '-'}',
                    ),
                    if (pedido['estado_pago'] != null)
                      Text(
                        pedido['estado_pago'] == 'COMPLETED'
                            ? 'Estado del pago: Pagado'
                            : 'Estado del pago: Pendiente',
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
      mostrarMensaje('No se pudo cargar el detalle del pedido');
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
        title: const Text('Mis pedidos'),
        actions: [
          IconButton(
            tooltip: 'Actualizar',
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
                        'Aún no has realizado pedidos',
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
                    final estado = pedido['estado'].toString();

                    return Card(
                      margin: const EdgeInsets.only(bottom: 12),
                      child: ListTile(
                        contentPadding: const EdgeInsets.all(12),
                        leading: const CircleAvatar(
                          child: Icon(Icons.receipt_long),
                        ),
                        title: Text(
                          'Pedido #${pedido['id']}',
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                        subtitle: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const SizedBox(height: 6),
                            Chip(
                              label: Text(estado),
                              side: BorderSide.none,
                              backgroundColor: colorEstado(estado)
                                  .withValues(alpha: 0.18),
                            ),
                            Text(pedido['createdAT']?.toString() ?? ''),
                          ],
                        ),
                        trailing: Text(
                          '\$${(pedido['total'] as num).toDouble().toStringAsFixed(2)}',
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                        onTap: () => mostrarDetalle(pedido),
                      ),
                    );
                  },
                ),
              ),
      ),
    );
  }
}
