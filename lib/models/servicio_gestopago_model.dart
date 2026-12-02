class ServicioGestopago {
  final int idProducto;
  final int idServicio;
  final String servicio;
  final String producto;
  final int idCatTipoServicio;
  final int? tipoFront;
  final bool? hasDigitoVerificador;
  final double precio;
  final bool? showAyuda;
  final String tipoReferencia;
  final String legend;
  final bool activo;
  final String? actualizadoEn;

  const ServicioGestopago({
    required this.idProducto,
    required this.idServicio,
    required this.servicio,
    required this.producto,
    required this.idCatTipoServicio,
    required this.precio,
    this.tipoFront,
    this.hasDigitoVerificador,
    this.showAyuda,
    this.tipoReferencia = '',
    this.legend = '',
    this.activo = true,
    this.actualizadoEn,
  });

  factory ServicioGestopago.fromJson(Map<String, dynamic> json) {
    int id(String key) {
      final value = json[key];
      if (value is! int || value < 1) {
        throw const FormatException('Identificador inválido');
      }
      return value;
    }

    String text(String key, {bool optional = false}) {
      final value = json[key];
      if (optional && value == null) return '';
      if (value is! String ||
          (!optional && value.trim().isEmpty) ||
          value.length > 16000) {
        throw const FormatException('Texto de catálogo inválido');
      }
      return value.trim();
    }

    bool? boolean(String key) {
      final value = json[key];
      if (value != null && value is! bool) {
        throw const FormatException('Booleano inválido');
      }
      return value as bool?;
    }

    final price = json['precio'];
    if (price is! num || !price.isFinite || price < 0 || price > 999999999) {
      throw const FormatException('Importe inválido');
    }
    final front = json['tipoFront'];
    if (front != null && (front is! int || front < 1)) {
      throw const FormatException('Tipo inválido');
    }
    return ServicioGestopago(
      idProducto: id('idProducto'),
      idServicio: id('idServicio'),
      servicio: text('servicio'),
      producto: text('producto'),
      idCatTipoServicio: id('idCatTipoServicio'),
      tipoFront: front as int?,
      hasDigitoVerificador: boolean('hasDigitoVerificador'),
      precio: price.toDouble(),
      showAyuda: boolean('showAyuda'),
      tipoReferencia: text('tipoReferencia', optional: true),
      legend: text('legend', optional: true),
    );
  }

  factory ServicioGestopago.fromDb(Map<String, dynamic> row) {
    final parsed = ServicioGestopago.fromJson({
      ...row,
      'hasDigitoVerificador': row['hasDigitoVerificador'] == null
          ? null
          : row['hasDigitoVerificador'] == 1,
      'showAyuda': row['showAyuda'] == null ? null : row['showAyuda'] == 1,
    });
    return ServicioGestopago(
      idProducto: parsed.idProducto,
      idServicio: parsed.idServicio,
      servicio: parsed.servicio,
      producto: parsed.producto,
      idCatTipoServicio: parsed.idCatTipoServicio,
      tipoFront: parsed.tipoFront,
      hasDigitoVerificador: parsed.hasDigitoVerificador,
      precio: parsed.precio,
      showAyuda: parsed.showAyuda,
      tipoReferencia: parsed.tipoReferencia,
      legend: parsed.legend,
      activo: row['activo'] == 1,
      actualizadoEn: row['actualizado_en'] as String?,
    );
  }

  Map<String, Object?> toDb(String updatedAt) => {
    'idProducto': idProducto,
    'idServicio': idServicio,
    'servicio': servicio,
    'producto': producto,
    'idCatTipoServicio': idCatTipoServicio,
    'tipoFront': tipoFront,
    'hasDigitoVerificador': hasDigitoVerificador == null
        ? null
        : hasDigitoVerificador!
        ? 1
        : 0,
    'precio': precio,
    'showAyuda': showAyuda == null
        ? null
        : showAyuda!
        ? 1
        : 0,
    'tipoReferencia': tipoReferencia,
    'legend': legend,
    'activo': 1,
    'actualizado_en': updatedAt,
  };

  // Tabla idCatTipoServicio de la documentación oficial; desconocidos conservan el ID.
  static const categorias = <int, String>{
    1: 'Movistar',
    2: 'Telcel',
    3: 'AT&T',
    4: 'Unefon',
    5: 'Pago de servicios',
    6: 'Nextel',
    7: 'Impuestos y gobierno',
    8: 'Productos financieros',
    9: 'Productos por catálogo',
    10: 'Servicios de prepago',
    11: 'Entretenimiento',
    12: 'Virgin',
    13: 'Otras recargas',
    14: 'Seguros',
    15: 'Derechos de agua',
    16: 'Juegos y sorteos',
    17: 'MazTiempo',
    18: 'Autopistas y transportes',
    19: 'Internet de prepago',
  };
  String get categoria =>
      categorias[idCatTipoServicio] ?? 'Categoría $idCatTipoServicio';
  String get etiquetaImporte => tipoFront == 1
      ? 'Precio'
      : tipoFront == 2
      ? 'Comisión reportada'
      : 'Importe reportado';
  String get importeFormateado => '\$${precio.toStringAsFixed(2)} MXN';
  String get descripcionReferencia => switch (tipoReferencia) {
    'a' || 'ab' => 'Número de teléfono',
    'b' || 'bc' => 'Número de cliente, contrato o servicio',
    'c' => 'Código de barras',
    _ => 'Consulta las instrucciones del proveedor',
  };
}

class CatalogoGestopago {
  final List<ServicioGestopago> productos;
  final DateTime fetchedAt;
  final DateTime syncAfter;
  final bool completo;
  final bool desactualizado;
  final int invalidos;
  const CatalogoGestopago({
    required this.productos,
    required this.fetchedAt,
    required this.syncAfter,
    required this.completo,
    this.desactualizado = false,
    this.invalidos = 0,
  });

  factory CatalogoGestopago.fromJson(Map<String, dynamic> json) {
    if (json['products'] is! List ||
        (json['products'] as List).length > 20000 ||
        json['complete'] is! bool ||
        json['stale'] is! bool) {
      throw const FormatException('Catálogo inválido');
    }
    final products = (json['products'] as List)
        .map(
          (item) => ServicioGestopago.fromJson(
            Map<String, dynamic>.from(item as Map),
          ),
        )
        .toList();
    if (json['total'] != products.length ||
        products.map((p) => p.idProducto).toSet().length != products.length) {
      throw const FormatException('Catálogo incompleto o duplicado');
    }
    final invalid = json['invalidCount'];
    final conflict = json['conflictCount'];
    if (invalid is! int ||
        invalid < 0 ||
        conflict is! int ||
        conflict < 0 ||
        (json['complete'] == true &&
            (invalid > 0 ||
                conflict > 0 ||
                products.isEmpty ||
                json['stale'] == true))) {
      throw const FormatException('Estado de catálogo inválido');
    }
    return CatalogoGestopago(
      productos: products,
      fetchedAt: DateTime.parse(json['fetchedAt'] as String).toUtc(),
      syncAfter: DateTime.parse(json['syncAfter'] as String).toUtc(),
      completo: json['complete'] as bool,
      desactualizado: json['stale'] as bool,
      invalidos: invalid,
    );
  }
}
