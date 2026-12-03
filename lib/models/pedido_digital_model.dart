class PedidoDigital {
  final Map<String, dynamic> datos;
  const PedidoDigital._(this.datos);
  factory PedidoDigital.fromJson(Map<String, dynamic> json) {
    if (json['id'] is! String ||
        !RegExp(r'^[a-f0-9-]{36}$').hasMatch(json['id'] as String) ||
        json['environment'] != 'sandbox' ||
        !((json['mode'] == null && json['simulated'] == true) ||
            (json['mode'] == 'simulated' && json['simulated'] == true) ||
            (json['mode'] == 'demo' && json['simulated'] == false)) ||
        json['currency'] != 'MXN' ||
        json['product'] is! String ||
        json['service'] is! String ||
        !const {
          'QUOTED',
          'PAYPAL_PENDING',
          'PAID',
          'PROCESSING',
          'UNKNOWN',
          'SUCCEEDED',
          'REFUND_REVIEW',
          'MANUAL_REVIEW',
          'CANCELLED',
        }.contains(json['state']) ||
        ['amount', 'baseAmount', 'feeAmount'].any(
          (key) =>
              json[key] is! String ||
              !RegExp(r'^\d+\.\d{2}$').hasMatch(json[key] as String),
        )) {
      throw const FormatException('Orden digital inválida');
    }
    return PedidoDigital._(Map.unmodifiable(json));
  }
  String get id => datos['id'] as String;
  String get producto => datos['product'] as String;
  String get servicio => datos['service'] as String;
  String get estado => datos['state'] as String;
  String get importe => datos['amount'] as String;
  bool get esDemo => datos['mode'] == 'demo';
  String get entorno => esDemo ? 'Gestopago DEMO' : 'Compra digital';
  bool get pagoConfirmado =>
      datos['paymentStatus'] == 'COMPLETED' && datos['captureId'] != null;
  bool get esIncidencia => pagoConfirmado && estado != 'SUCCEEDED';
  Map? get _comprobante {
    final value = datos['receipt'];
    return pagoConfirmado && value is Map && value['version'] == 1
        ? value
        : null;
  }

  String? get autorizacionPrueba {
    final value = _comprobante?['testAuthorization'];
    return !esDemo &&
            datos['simulated'] == true &&
            value is String &&
            RegExp(r'^[0-9]{10}$').hasMatch(value)
        ? value
        : null;
  }

  String? get leyendaServicio {
    final value = _comprobante?['legend'];
    return value is String && value.trim().isNotEmpty && value.length <= 8000
        ? value
        : null;
  }

  String? get tipoServicio {
    final value = _comprobante?['serviceType'];
    return value is String && value.isNotEmpty && value.length <= 80
        ? value
        : null;
  }

  String get estadoPaypal => switch (datos['paymentStatus']) {
    'COMPLETED' => 'Confirmado',
    'REVIEW' => 'Requiere revisión',
    _ => datos['captureId'] != null ? 'Captura registrada' : 'Pendiente',
  };
  String get fecha =>
      DateTime.tryParse(datos['createdAt']?.toString() ?? '')
          ?.toLocal()
          .toString() ??
      'Fecha no disponible';
  String get estadoProveedor => switch (datos['providerStatus']) {
    'CONFIRMED' => 'Confirmado',
    'NOT_APPLIED' => 'Operación no aplicada según respuesta documentada',
    'UNCERTAIN' => 'Resultado incierto; conciliación pendiente',
    'REQUIRES_REVIEW' => 'En revisión',
    'PENDING' => 'Entrega pendiente',
    'NOT_REQUESTED' => 'Sin solicitud de entrega',
    _ => descripcionEstado,
  };
  bool get procesando =>
      const {'PAID', 'PROCESSING', 'UNKNOWN'}.contains(estado);
  bool get pendientePago => const {'QUOTED', 'PAYPAL_PENDING'}.contains(estado);
  String get descripcionEstado => switch (estado) {
    'QUOTED' => 'Cotización lista',
    'PAYPAL_PENDING' => 'Pendiente de autorizar o verificar en PayPal',
    'PAID' || 'PROCESSING' =>
      esDemo
          ? 'Pago confirmado. Procesando en Gestopago DEMO'
          : 'Pago confirmado. Procesando solicitud',
    'UNKNOWN' => 'Resultado pendiente de conciliación. No repitas la compra',
    'SUCCEEDED' =>
      esDemo ? 'Operación aceptada por Gestopago DEMO' : 'Registro finalizado',
    'REFUND_REVIEW' => 'Proveedor informa operación no aplicada. Pago pendiente de revisión; sin reembolso automático',
    'MANUAL_REVIEW' => 'En revisión',
    'CANCELLED' => 'Compra cancelada',
    _ => estado,
  };
}
