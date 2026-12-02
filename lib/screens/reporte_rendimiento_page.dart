import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../sqlhelper.dart';

class ReporteRendimientoPage extends StatefulWidget {
  const ReporteRendimientoPage({super.key});

  @override
  State<ReporteRendimientoPage> createState() => _ReporteRendimientoPageState();
}

class _ReporteRendimientoPageState extends State<ReporteRendimientoPage> {
  Map<String, dynamic>? resumen;
  List<Map<String, dynamic>> actividad = [];
  bool cargando = true;
  String? error;

  @override
  void initState() {
    super.initState();
    cargarReporte();
  }

  Future<void> cargarReporte() async {
    if (mounted) setState(() => cargando = true);
    try {
      final datosResumen = await SQLHelper.obtenerResumenRendimientoAdmin();
      final datosActividad = await SQLHelper.obtenerActividadRecienteAdmin();
      if (!mounted) return;
      setState(() {
        resumen = datosResumen;
        actividad = datosActividad;
        error = null;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => error = 'No se pudo cargar el reporte.');
    } finally {
      if (mounted) setState(() => cargando = false);
    }
  }

  String dinero(dynamic valor) {
    final cantidad = valor is num
        ? valor
        : num.tryParse(valor?.toString() ?? '') ?? 0;
    return '\$${cantidad.toStringAsFixed(2)} MXN';
  }

  Widget indicador(IconData icono, String titulo, String valor) {
    return Card(
      child: ListTile(
        leading: Icon(icono),
        title: Text(titulo),
        subtitle: Text(
          valor,
          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Reporte de rendimiento'),
        actions: [
          IconButton(
            tooltip: 'Actualizar reporte',
            onPressed: cargarReporte,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: ResponsiveBody(
        maxWidth: 1200,
        child: cargando
            ? const Center(child: CircularProgressIndicator())
            : error != null
            ? Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(error!),
                    TextButton(
                      onPressed: cargarReporte,
                      child: const Text('Reintentar'),
                    ),
                  ],
                ),
              )
            : RefreshIndicator(
                onRefresh: cargarReporte,
                child: ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Text(
                      'Resumen de ventas',
                      style: Theme.of(context).textTheme.titleLarge,
                    ),
                    const SizedBox(height: 10),
                    indicador(
                      Icons.shopping_bag_outlined,
                      'Pedidos registrados',
                      '${resumen?['pedidos'] ?? 0}',
                    ),
                    indicador(
                      Icons.attach_money,
                      'Ingresos por ventas',
                      dinero(resumen?['ingresos']),
                    ),
                    indicador(
                      Icons.schedule,
                      'Pendientes',
                      '${resumen?['pendientes'] ?? 0}',
                    ),
                    indicador(
                      Icons.check_circle_outline,
                      'Atendidos',
                      '${resumen?['atendidos'] ?? 0}',
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      'Los importes corresponden a pedidos registrados con el pago de prueba.',
                    ),
                    const SizedBox(height: 28),
                    Text(
                      'Actividad reciente',
                      style: Theme.of(context).textTheme.titleLarge,
                    ),
                    const SizedBox(height: 10),
                    if (actividad.isEmpty)
                      const Text('Todavía no hay pedidos registrados.'),
                    for (final pedido in actividad)
                      Card(
                        child: ListTile(
                          title: Text(
                            'Pedido #${pedido['id']} · ${pedido['estado']}',
                          ),
                          subtitle: Text(pedido['createdAT']?.toString() ?? ''),
                          trailing: Text(dinero(pedido['total'])),
                        ),
                      ),
                  ],
                ),
              ),
      ),
    );
  }
}
