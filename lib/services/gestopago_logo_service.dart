import 'dart:async';
import 'dart:typed_data';

import 'gestopago_repository.dart';
import 'gestopago_service.dart';

class GestopagoLogoService {
  final GestopagoRepository repository;
  final GestopagoService service;
  final DateTime Function() now;
  final Map<int, Future<Uint8List?>> _pending = {};
  final Map<int, Uint8List> _memory = {};
  final Map<int, DateTime> _retry = {};
  final List<Completer<void>> _queue = [];
  int _active = 0;
  GestopagoLogoService({
    required this.repository,
    required this.service,
    DateTime Function()? now,
  }) : now = now ?? DateTime.now;

  Future<Uint8List?> obtener(int idServicio, int? userId) {
    if (_memory.containsKey(idServicio)) {
      return Future.value(_memory[idServicio]);
    }
    return _pending.putIfAbsent(
      idServicio,
      () => _load(idServicio, userId).whenComplete(() {
        _pending.remove(idServicio);
      }),
    );
  }

  Future<Uint8List?> _load(int id, int? userId) async {
    try {
      final saved = await repository.consultarLogo(id);
      if (saved != null) {
        _remember(id, saved.bytes);
        if (now().difference(saved.actualizadoEn) >= const Duration(days: 7) &&
            userId != null &&
            service.tieneAcceso(userId)) {
          unawaited(_download(id, userId).then((_) {}));
        }
        return saved.bytes;
      }
    } catch (_) {
      /* Un error de caché no impide cargar el catálogo. */
    }
    if (userId == null ||
        !service.tieneAcceso(userId) ||
        now().isBefore(_retry[id] ?? DateTime.fromMillisecondsSinceEpoch(0))) {
      return null;
    }
    return _download(id, userId);
  }

  void _remember(int id, Uint8List bytes) {
    // Acotar también la memoria; los logos restantes siguen en SQLite.
    _memory[id] = bytes;
    while (_memory.length > 64 ||
        _memory.values.fold<int>(0, (sum, item) => sum + item.length) >
            8 * 1024 * 1024) {
      _memory.remove(_memory.keys.first);
    }
  }

  Future<Uint8List?> _download(int id, int userId) async {
    if (_active >= 4) {
      final ready = Completer<void>();
      _queue.add(ready);
      await ready.future;
    } else {
      _active++;
    }
    final version = GestopagoService.versionSesion;
    try {
      if (!service.tieneAcceso(userId)) return null;
      final png = await service.obtenerLogo(userId, id);
      if (version != GestopagoService.versionSesion) return null;
      _remember(id, png);
      try {
        await repository.guardarLogo(id, png, now());
      } catch (_) {
        /* Usar imagen en memoria si no se puede guardar. */
      }
      _retry.remove(id);
      return png;
    } catch (_) {
      _retry[id] = now().add(const Duration(minutes: 5));
      return _memory[id];
    } finally {
      if (_queue.isNotEmpty) {
        _queue.removeAt(0).complete();
      } else {
        _active--;
      }
    }
  }
}
