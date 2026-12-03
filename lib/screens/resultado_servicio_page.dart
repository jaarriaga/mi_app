import '../widgets/responsive_body.dart';

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:url_launcher/url_launcher.dart';

import '../models/pedido_digital_model.dart';
import '../services/gestopago_service.dart';
import '../services/pedidos_digitales_service.dart';

class ResultadoServicioPage extends StatefulWidget {
  final int userId;
  final String orderId;
  final GestopagoService? conexion;
  final bool revision;
  const ResultadoServicioPage({
    super.key,
    required this.userId,
    required this.orderId,
    this.conexion,
    this.revision = false,
  });
  @override
  State<ResultadoServicioPage> createState() => _ResultadoServicioPageState();
}

class _ResultadoServicioPageState extends State<ResultadoServicioPage>
    with WidgetsBindingObserver {
  late final GestopagoService _conexion = widget.conexion ?? GestopagoService();
  late final PedidosDigitalesService _api = PedidosDigitalesService(_conexion);
  PedidoDigital? _order;
  Timer? _poll;
  bool _busy = false;
  String? _error;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    if (widget.conexion == null) _conexion.dispose();
    super.dispose();
  }

  void _setOrder(PedidoDigital order) {
    if (!mounted) return;
    _poll?.cancel();
    setState(() {
      _order = order;
      _error = null;
    });
    if (order.procesando && !widget.revision) {
      _poll = Timer(const Duration(seconds: 4), _load);
    }
  }

  Future<void> _load() async {
    if (_busy) return;
    await _action(
      () async => _setOrder(
        await _api.consultar(
          widget.userId,
          widget.orderId,
          revision: widget.revision,
        ),
      ),
    );
  }

  Future<void> _action(Future<void> Function() fn) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await fn();
    } on GestopagoException catch (e) {
      if (mounted) setState(() => _error = e.mensaje);
    } catch (_) {
      if (mounted) {
        setState(
          () => _error = 'No se pudo confirmar la respuesta. Conserva la orden y actualiza su estado.',
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _open() => _action(() async {
    final result = await _api.abrirPaypal(widget.userId, widget.orderId);
    _setOrder(
      PedidoDigital.fromJson(Map<String, dynamic>.from(result['order'] as Map)),
    );
    final url = result['approvalUrl'];
    if (url == null) return;
    final uri = Uri.parse(url as String);
    if (uri.scheme != 'https' ||
        uri.host != 'www.sandbox.paypal.com' ||
        uri.userInfo.isNotEmpty) {
      throw const FormatException();
    }
    if (kIsWeb) {
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: const Text('Autorizar en PayPal Sandbox'),
          content: const Text(
            'Abre PayPal, autoriza el pago y regresa a esta compra para verificarlo.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Después'),
            ),
            FilledButton(
              onPressed: () async {
                final opened = await launchUrl(
                  uri,
                  webOnlyWindowName: '_blank',
                );
                if (dialogContext.mounted && opened) {
                  Navigator.pop(dialogContext);
                }
              },
              child: const Text('Abrir PayPal Sandbox'),
            ),
          ],
        ),
      );
      return;
    }
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      throw const FormatException();
    }
  });
  Future<void> _verify() => _action(
    () async => _setOrder(await _api.verificar(widget.userId, widget.orderId)),
  );
  Future<void> _cancel() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancelar compra digital'),
        content: const Text(
          'Se conservará la orden en tu historial. Un pago capturado requiere revisión y no se cancela desde aquí.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Volver'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Cancelar compra'),
          ),
        ],
      ),
    );
    if (confirmed == true && mounted) {
      await _action(
        () async =>
            _setOrder(await _api.cancelar(widget.userId, widget.orderId)),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final order = _order;
    final application = order?.datos['application'] as Map?;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Compra digital'),
        actions: [
          IconButton(
            onPressed: _busy ? null : _load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: ResponsiveBody(
        maxWidth: 1200,
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            if (order?.esDemo == true)
              Card(
                child: Padding(
                  padding: EdgeInsets.all(16),
                  child: Text('PRUEBA: PayPal Sandbox. Gestopago DEMO.'),
                ),
              ),
            SelectableText('Orden: ${widget.orderId}'),
            if (_busy) const LinearProgressIndicator(),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Text(_error!),
              ),
            if (order != null) ...[
              const SizedBox(height: 20),
              Text(
                order.producto,
                style: Theme.of(context).textTheme.titleLarge,
              ),
              Text(order.servicio),
              Text('Fecha: ${order.fecha}'),
              Text('PayPal Sandbox: ${order.estadoPaypal}'),
              if (order.esDemo || order.datos['providerStatus'] != null)
                Text(
                  '${order.esDemo ? 'Gestopago' : 'Servicio'}: ${order.estadoProveedor}',
                ),
              if (order.esIncidencia)
                const Text(
                  'Pago recibido. Tu solicitud está en revisión; la entrega aún no está confirmada. No vuelvas a pagar.',
                ),
              const SizedBox(height: 16),
              Text(order.descripcionEstado),
              if (order.procesando)
                const Padding(
                  padding: EdgeInsets.all(16),
                  child: Center(child: CircularProgressIndicator()),
                ),
              if (order.estado == 'UNKNOWN')
                const Text(
                  'La verificación tiene un límite de intentos y pausas entre consultas. No vuelvas a pagar.',
                ),
              if (order.estado == 'MANUAL_REVIEW')
                const Text(
                  'Puedes consultar el avance de esta solicitud en Compras digitales.',
                ),
              if (application?['telefono'] != null)
                Text('Teléfono: ${application!['telefono']}'),
              if (application?['referencia'] != null)
                Text('Referencia: ${application!['referencia']}'),
              const SizedBox(height: 20),
              Text('Importe: \$${order.datos['baseAmount']} MXN'),
              Text('Comisiones: \$${order.datos['feeAmount']} MXN'),
              Text(
                'Total: \$${order.importe} MXN',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              if (order.autorizacionPrueba != null) ...[
                const SizedBox(height: 16),
                SelectableText(
                  'Número de autorización (prueba): ${order.autorizacionPrueba}',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ],
              if (order.pendientePago && !widget.revision) ...[
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: _busy ? null : _open,
                  child: const Text('Abrir PayPal Sandbox'),
                ),
                const Text(
                  'Autoriza en PayPal, regresa a la aplicación y verifica el pago.',
                ),
                OutlinedButton(
                  onPressed: _busy ? null : _verify,
                  child: const Text('Verificar pago y continuar'),
                ),
                TextButton(
                  onPressed: _busy ? null : _cancel,
                  child: const Text('Cancelar compra'),
                ),
              ],
              const SizedBox(height: 20),
              if (widget.revision && order.datos['providerError'] != null)
                Text('Diagnóstico: ${order.datos['providerError']}'),
              for (final field in {
                'paypalOrderId': 'Orden PayPal',
                'captureId': 'Captura PayPal',
                if (order.esDemo) ...{
                  'upc': 'UPC Gestopago DEMO',
                  'code': 'Código Gestopago DEMO',
                  'message': 'Respuesta del servicio',
                  'transactionId': 'ID de transacción Gestopago DEMO',
                  'authorization': 'Autorización Gestopago DEMO',
                },
              }.entries)
                if (order.datos[field.key] != null &&
                    (!const {
                          'transactionId',
                          'authorization',
                        }.contains(field.key) ||
                        (RegExp(r'^[A-Za-z0-9]+$')
                                .hasMatch(order.datos[field.key].toString()) &&
                            !RegExp(r'^0+$')
                                .hasMatch(order.datos[field.key].toString()))))
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: SelectableText(
                      '${field.value}: ${order.datos[field.key]}',
                    ),
                  ),
              if (order.leyendaServicio != null) ...[
                const SizedBox(height: 20),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          order.tipoServicio ?? 'Información del servicio',
                          style: Theme.of(context).textTheme.titleMedium,
                        ),
                        const SizedBox(height: 8),
                        SelectableText(order.leyendaServicio!),
                        if (order.esIncidencia) ...[
                          const SizedBox(height: 8),
                          const Text(
                            'La entrega del servicio sigue sujeta a confirmación del proveedor.',
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ],
              if (widget.revision) ...[
                const SizedBox(height: 20),
                const Text('Historial de revisión (solo lectura)'),
                for (final event
                    in (order.datos['events'] as List? ?? const []))
                  ListTile(
                    title: Text(
                      '${event['operation']} · ${event['createdAt']}',
                    ),
                    subtitle: Text(
                      'HTTP: ${event['httpStatus'] ?? 'sin respuesta'} · Código: ${event['code'] ?? 'no recibido'}\n${event['message'] ?? event['error'] ?? 'Sin confirmación del proveedor'}',
                    ),
                  ),
              ],
              if (order.estado == 'REFUND_REVIEW')
                const Text(
                  'Un administrador debe revisar la captura para gestionar un posible reembolso en PayPal Sandbox. No se ha reembolsado automáticamente.',
                ),
              const SizedBox(height: 20),
              const Text(
                'Puedes salir y retomar esta orden desde Compras digitales después de iniciar sesión.',
              ),
            ],
          ],
        ),
      ),
    );
  }
}
