import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../models/servicio_gestopago_model.dart';
import '../services/gestopago_service.dart';
import '../services/pedidos_digitales_service.dart';
import 'resultado_servicio_page.dart';

class CompraServicioPage extends StatefulWidget {
  final ServicioGestopago servicio;
  final int userId;
  final GestopagoService? conexion;
  const CompraServicioPage({
    super.key,
    required this.servicio,
    required this.userId,
    this.conexion,
  });
  @override
  State<CompraServicioPage> createState() => _CompraServicioPageState();
}

class _CompraServicioPageState extends State<CompraServicioPage> {
  late final GestopagoService _conexion = widget.conexion ?? GestopagoService();
  late final PedidosDigitalesService _api = PedidosDigitalesService(_conexion);
  final _form = GlobalKey<FormState>();
  final _reference = TextEditingController(),
      _repeat = TextEditingController(),
      _amount = TextEditingController();
  final _key = PedidosDigitalesService.nuevaSolicitud();
  Map<String, dynamic>? _options;
  String? _error;
  bool _busy = false;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final result = await _api.opciones(
        widget.userId,
        widget.servicio.idProducto,
      );
      if (mounted) {
        setState(() {
          _options = result;
          if (result['fixedTelephone'] is String) {
            _reference.text = result['fixedTelephone'] as String;
            _repeat.text = _reference.text;
          }
        });
      }
    } on GestopagoException catch (e) {
      if (mounted) setState(() => _error = e.mensaje);
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'No se pudo consultar la disponibilidad.');
      }
    }
  }

  @override
  void dispose() {
    _reference.dispose();
    _repeat.dispose();
    _amount.dispose();
    if (widget.conexion == null) _conexion.dispose();
    super.dispose();
  }

  Future<void> _quote() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final phone = (_options!['policy'] as Map)['input'] == 'phone';
      final asksAmount =
          !phone && (_options!['policy'] as Map)['pricing'] != 'catalog-price';
      final order = await _api.crear(
        widget.userId,
        widget.servicio.idProducto,
        phone
            ? {'telefono': _reference.text}
            : {
                'referencia': _reference.text,
                if (asksAmount) 'montoPago': _amount.text,
              },
        _key,
      );
      if (!mounted) return;
      await Navigator.pushReplacement(
        context,
        MaterialPageRoute<void>(
          builder: (_) => ResultadoServicioPage(
            userId: widget.userId,
            orderId: order.id,
            conexion: widget.conexion,
          ),
        ),
      );
    } on GestopagoException catch (e) {
      if (mounted) setState(() => _error = e.mensaje);
    } catch (_) {
      if (mounted) {
        setState(
          () => _error = 'No se pudo confirmar la solicitud. Consulta el historial antes de repetirla.',
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final available = _options?['available'] == true;
    final policy = _options?['policy'] as Map?;
    final phone = policy?['input'] == 'phone';
    final fixedPrice = phone || policy?['pricing'] == 'catalog-price';
    final numericReference = phone || policy?['referenceNumericOnly'] != false;
    final practiceAmount = policy?['pricing'] == 'practice-amount';
    return Scaffold(
      appBar: AppBar(title: const Text('Comprar servicio')),
      body: ResponsiveBody(
        maxWidth: 1200,
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(
              widget.servicio.producto,
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 16),
            if (_options?['mode'] == 'demo')
              Card(
                child: Padding(
                  padding: EdgeInsets.all(16),
                  child: Text(
                    'Gestopago DEMO y PayPal Sandbox. Solo se permite el caso de prueba autorizado.',
                  ),
                ),
              ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Text(_error!),
              ),
            if (_options == null && _error == null)
              const Center(child: CircularProgressIndicator()),
            if (_options != null && !available)
              Text(
                GestopagoException(
                  _options!['reason'] as String? ?? 'DIGITAL_DISABLED',
                ).mensaje,
              ),
            if (available)
              Form(
                key: _form,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextFormField(
                      controller: _reference,
                      readOnly: _options?['mode'] == 'demo',
                      enabled: !_busy,
                      decoration: InputDecoration(
                        labelText: phone
                            ? 'Teléfono (10 dígitos)'
                            : 'Referencia',
                      ),
                      keyboardType: numericReference
                          ? TextInputType.number
                          : TextInputType.text,
                      inputFormatters: numericReference
                          ? [FilteringTextInputFormatter.digitsOnly]
                          : [],
                      maxLength: phone
                          ? 10
                          : policy!['referenceMaxLength'] as int,
                      validator: (value) {
                        final min = phone
                            ? 10
                            : policy!['referenceMinLength'] as int;
                        return value == null || value.length < min
                            ? 'Revisa el dato requerido'
                            : null;
                      },
                    ),
                    TextFormField(
                      controller: _repeat,
                      readOnly: _options?['mode'] == 'demo',
                      enabled: !_busy,
                      decoration: InputDecoration(
                        labelText: phone
                            ? 'Confirma el teléfono'
                            : 'Confirma la referencia',
                      ),
                      keyboardType: numericReference
                          ? TextInputType.number
                          : TextInputType.text,
                      inputFormatters: numericReference
                          ? [FilteringTextInputFormatter.digitsOnly]
                          : [],
                      maxLength: phone
                          ? 10
                          : policy!['referenceMaxLength'] as int,
                      validator: (value) => value != _reference.text
                          ? 'Los datos no coinciden'
                          : null,
                    ),
                    if (!phone && !fixedPrice)
                      TextFormField(
                        controller: _amount,
                        enabled: !_busy,
                        decoration: InputDecoration(
                          labelText: practiceAmount
                              ? 'Importe a pagar (MXN)'
                              : 'Importe del recibo (MXN)',
                        ),
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        validator: (value) =>
                            value == null ||
                                !RegExp(r'^\d{1,7}(\.\d{1,2})?$')
                                    .hasMatch(value) ||
                                (double.tryParse(value) ?? 0) <= 0
                            ? 'Escribe un importe válido'
                            : null,
                      ),
                    const SizedBox(height: 16),
                    Text(
                      fixedPrice
                          ? 'Precio: \$${_options!['catalogAmount']} MXN'
                          : practiceAmount
                          ? 'Indica el importe a pagar y revisa el total antes de continuar.'
                          : 'Comisión del servicio: \$${_options!['catalogAmount']} MXN',
                    ),
                    Text(
                      'Comisión adicional: \$${((policy!['merchantFeeCents'] as num) / 100).toStringAsFixed(2)} MXN',
                    ),
                    const Text(
                      'Revisa el total en el siguiente paso antes de pagar.',
                    ),
                    const SizedBox(height: 20),
                    FilledButton(
                      onPressed: _busy ? null : _quote,
                      child: Text(_busy ? 'Cotizando…' : 'Revisar cotización'),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}
