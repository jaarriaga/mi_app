import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../models/pedido_digital_model.dart';
import '../services/gestopago_service.dart';
import '../services/pedidos_digitales_service.dart';
import '../sqlhelper.dart';
import 'resultado_servicio_page.dart';

class PedidosDigitalesPage extends StatefulWidget {
  final int? userId;
  final GestopagoService? conexion;
  final bool revision;
  const PedidosDigitalesPage({
    super.key,
    this.userId,
    this.conexion,
    this.revision = false,
  });
  @override
  State<PedidosDigitalesPage> createState() => _PedidosDigitalesPageState();
}

class _PedidosDigitalesPageState extends State<PedidosDigitalesPage> {
  late final GestopagoService _conexion = widget.conexion ?? GestopagoService();
  List<PedidoDigital> _orders = [];
  String? _error;
  String? _cursor;
  bool _loading = true;
  late String _filtro = widget.revision ? 'incidents' : 'all';
  int? get _userId => widget.userId ?? SQLHelper.usuarioActualId;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    if (widget.conexion == null) _conexion.dispose();
    super.dispose();
  }

  Future<void> _load({bool more = false}) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      if (_userId == null) {
        throw const GestopagoException('DIGITAL_LOGIN_REQUIRED');
      }
      final orders = await PedidosDigitalesService(_conexion).historial(
        _userId!,
        cursor: more ? _cursor : null,
        filtro: _filtro,
        revision: widget.revision,
      );
      if (mounted) {
        setState(() {
          _orders = more ? [..._orders, ...orders.ordenes] : orders.ordenes;
          _cursor = orders.siguiente;
        });
      }
    } on GestopagoException catch (e) {
      if (mounted) setState(() => _error = e.mensaje);
    } catch (_) {
      if (mounted) {
        setState(
          () => _error = 'No se pudo cargar el historial. Intenta nuevamente.',
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        widget.revision ? 'Revisión de compras digitales' : 'Compras digitales',
      ),
      actions: [
        IconButton(
          onPressed: _loading ? null : _load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: ResponsiveBody(
      maxWidth: 1200,
      child: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Wrap(
              spacing: 8,
              children: [
                for (final entry in const {
                  'all': 'Todas',
                  'completed': 'Completadas',
                  'incidents': 'En revisión',
                }.entries)
                  ChoiceChip(
                    label: Text(entry.value),
                    selected: _filtro == entry.key,
                    onSelected: _loading
                        ? null
                        : (_) {
                            setState(() => _filtro = entry.key);
                            _load();
                          },
                  ),
              ],
            ),
            if (widget.revision)
              const Text(
                'Consulta administrativa de solo lectura. El servidor verifica los permisos.',
              ),
            if (_loading) const LinearProgressIndicator(),
            if (_error != null)
              Padding(padding: const EdgeInsets.all(16), child: Text(_error!)),
            if (!_loading && _error == null && _orders.isEmpty)
              const Padding(
                padding: EdgeInsets.all(16),
                child: Text('Aún no tienes compras digitales.'),
              ),
            for (final order in _orders)
              Card(
                child: ListTile(
                  title: Text(order.producto),
                  subtitle: Text(
                    '${order.descripcionEstado}\n\$${order.importe} MXN · ${order.fecha}',
                  ),
                  isThreeLine: true,
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () async {
                    await Navigator.push(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) => ResultadoServicioPage(
                          userId: _userId!,
                          orderId: order.id,
                          revision: widget.revision,
                          conexion: _conexion,
                        ),
                      ),
                    );
                    if (mounted) await _load();
                  },
                ),
              ),
            if (_cursor != null)
              TextButton(
                onPressed: _loading ? null : () => _load(more: true),
                child: const Text('Cargar más compras'),
              ),
          ],
        ),
      ),
    ),
  );
}
