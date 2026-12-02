import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../models/servicio_gestopago_model.dart';
import '../models/servicio_logo_model.dart';
import 'backend_config.dart';
import 'app_backend.dart';

class GestopagoException implements Exception {
  final String code;
  const GestopagoException(this.code);
  String get mensaje => switch (code) {
    'SERVICES_UNAUTHORIZED' || 'SERVICES_FORBIDDEN' || 'ACCESS_USER_MISMATCH' =>
      'Inicia sesión nuevamente para actualizar el catálogo de Servicios.',
    'LOGIN_INVALID_CODE' => 'Código incorrecto o vencido. Después de 5 intentos, inicia sesión de nuevo.',
    'DIGITAL_LOGIN_REQUIRED' =>
      'Vuelve a iniciar sesión para autorizar compras digitales.',
    'DIGITAL_REVIEW_FORBIDDEN' => 'Tu sesión no tiene permiso de revisión en el backend. El administrador debe autorizar tu correo verificado.',
    'DIGITAL_DISABLED' => 'Las compras digitales aún no están habilitadas. Puedes consultar el catálogo.',
    'GESTOPAGO_DEMO_PROFILE_INVALID' => 'El administrador debe configurar el perfil autorizado de Gestopago DEMO antes de pagar.',
    'GESTOPAGO_DEMO_CASE_ONLY' => 'Solo está disponible el caso DEMO: producto 582, servicio 133 y teléfono 5555555551.',
    'GESTOPAGO_DEMO_PROFILE_MISMATCH' => 'El perfil DEMO cambió. Conserva la orden y solicita revisión al administrador.',
    'DIGITAL_DEMO_PAUSED' => 'El modo Gestopago DEMO está pausado. Conserva esta orden y consulta al administrador.',
    'DIGITAL_PRODUCT_NOT_CONFIGURED' || 'DIGITAL_POLICY_INVALID' => 'Este producto requiere confirmar sus reglas e importe antes de habilitar la compra.',
    'DIGITAL_SANDBOX_REQUIRED' =>
      'Las compras digitales solo están disponibles en pruebas Sandbox.',
    'DIGITAL_CATALOG_NOT_FRESH' => 'El catálogo del servidor requiere una actualización vigente antes de comprar. Consulta al administrador.',
    'CATALOG_NOT_AVAILABLE' => 'El servidor aún no tiene un catálogo guardado. Consulta al administrador.',
    'DIGITAL_INVALID_PHONE' => 'Escribe un teléfono de 10 dígitos.',
    'DIGITAL_INVALID_REFERENCE' => 'Revisa la referencia del servicio.',
    'DIGITAL_INVALID_AMOUNT' => 'Revisa el importe y los límites del producto.',
    'DIGITAL_QUOTE_EXPIRED' =>
      'La cotización venció. Vuelve a seleccionar el servicio.',
    'DIGITAL_ORDER_BUSY' =>
      'La orden está siendo verificada. Espera y actualiza su estado.',
    'DIGITAL_PAYMENT_REVIEW' || 'DIGITAL_CAPTURE_REQUIRES_REVIEW' =>
      'El pago requiere revisión. Conserva esta orden y no hagas otro pago.',
    'ORDER_NOT_APPROVED' =>
      'Autoriza primero el pago en PayPal y luego vuelve a verificar.',
    'VERIFY_PAYMENT_FIRST' =>
      'Verifica el pago antes de cancelar; podría estar capturado.',
    'DIGITAL_REQUEST_CONFLICT' =>
      'La solicitud ya existe con otros datos. Consulta tu historial.',
    'DIGITAL_ORDER_NOT_FOUND' => 'No se encontró esta orden en tu cuenta.',
    'DIGITAL_CANCELLED' => 'Esta compra fue cancelada. Consulta tu historial.',
    'DIGITAL_RATE_LIMIT' =>
      'Espera un momento antes de volver a consultar tu compra.',
    'DIGITAL_INVALID_REQUEST' => 'Revisa los datos de la compra digital.',
    'DIGITAL_PAYPAL_BINDING_INVALID' || 'INVALID_PAYPAL_ORDER' => 'El pago no coincide con esta orden. Solicita una revisión al administrador.',
    'PAYPAL_NOT_CONFIGURED' || 'PAYPAL_CREDENTIALS_INVALID' => 'El administrador debe revisar la configuración PayPal Sandbox del servidor.',
    'PAYPAL_UNAVAILABLE' => 'No se pudo confirmar la respuesta de PayPal. Conserva la orden y verifica nuevamente.',
    'DIGITAL_STORAGE_UNAVAILABLE' || 'DIGITAL_REQUEST_FAILED' => 'No se pudo consultar la compra digital. Conserva tu orden e intenta nuevamente.',
    'LOGIN_RATE_LIMIT' =>
      'Espera unos minutos antes de solicitar otro código de inicio de sesión.',
    'SERVER_TIMEOUT' =>
      'El servidor tardó demasiado. Espera un minuto e intenta nuevamente.',
    'LOGIN_STORAGE_FAILED' ||
    'LOGIN_REQUEST_FAILED' ||
    'INVALID_LOGIN_RESPONSE' ||
    'LOGIN_INVALID_REQUEST' =>
      'No se pudo iniciar sesión con el servidor. Intenta de nuevo.',
    'LOGIN_MAIL_NOT_CONFIGURED' =>
      'Configura el correo de inicio de sesión en el backend.',
    'LOGIN_MAIL_FAILED' =>
      'No se pudo enviar el correo de inicio de sesión. Intenta de nuevo.',
    'BACKEND_OUTDATED' => 'Reinicia el backend con npm start para cargar el acceso automático a Servicios.',
    'GESTOPAGO_NOT_CONFIGURED' =>
      'El administrador debe configurar la conexión con GestoPago.',
    'NETWORK_ERROR' =>
      'Sin conexión al servidor. Puedes consultar los servicios guardados.',
    'SERVICES_RATE_LIMIT' || 'GESTOPAGO_DAILY_LIMIT' || 'CATALOG_RETRY_LATER' =>
      'Intenta actualizar más tarde. Se conservan los servicios guardados.',
    'EMPTY_UPSTREAM_CATALOG' => 'El proveedor devolvió un catálogo vacío. Se conservaron los datos locales.',
    'INVALID_BACKEND_URL' => 'La dirección del servidor de Servicios no está configurada correctamente.',
    _ => 'No se pudo actualizar el catálogo. Se conservan los servicios guardados.',
  };
}

class GestopagoService {
  static http.Client Function() clientFactory = http.Client.new;
  static String get defaultBaseUrl => BackendConfig.baseUrl;
  static final Map<int, String> _access = {};
  static final Map<int, String> _verifiedEmails = {};
  static final Map<int, String> _servers = {};
  static final Map<int, Future<CatalogoGestopago>> _pending = {};
  static int _sessionVersion = 0;
  static int get versionSesion => _sessionVersion;
  final http.Client _client;
  final String baseUrl;
  GestopagoService({http.Client? client, String? baseUrl})
    : baseUrl = baseUrl ?? defaultBaseUrl,
      _client = client ?? clientFactory();
  bool tieneAcceso(int userId) => _access.containsKey(userId);
  static bool sesionVerificada(int userId, String email) =>
      _access[userId]?.startsWith('sga_') == true &&
      _verifiedEmails[userId] == email.toLowerCase();

  static void cerrarSesion({bool revocar = false}) {
    AppBackend.token = null;
    if (revocar) {
      for (final entry in _access.entries) {
        if (!entry.value.startsWith('sga_')) continue;
        final service = GestopagoService(baseUrl: _servers[entry.key]!);
        unawaited(service._revocar(entry.value).whenComplete(service.dispose));
      }
    }
    _sessionVersion++;
    _access.clear();
    _verifiedEmails.clear();
    _servers.clear();
    _pending.clear();
  }

  Future<Map<String, dynamic>> _request(
    String path, {
    String? access,
    Map<String, dynamic>? body,
    String? idempotencyKey,
  }) async {
    try {
      final base = Uri.parse(baseUrl.replaceFirst(RegExp(r'/$'), ''));
      if (!['http', 'https'].contains(base.scheme) ||
          base.host.isEmpty ||
          base.userInfo.isNotEmpty ||
          base.query.isNotEmpty ||
          base.fragment.isNotEmpty ||
          (kReleaseMode && base.scheme != 'https')) {
        throw const GestopagoException('INVALID_BACKEND_URL');
      }
      final uri = Uri.parse('$base/$path');
      final headers = {
        if (access != null) 'Authorization': 'Bearer $access',
        'Accept': 'application/json',
        if (body != null) 'Content-Type': 'application/json',
        'Idempotency-Key': ?idempotencyKey,
      };
      final response =
          await (body == null
                  ? _client.get(uri, headers: headers)
                  : _client.post(uri, headers: headers, body: jsonEncode(body)))
              .timeout(const Duration(seconds: 45));
      if (response.statusCode == 404 && !path.startsWith('digital-orders')) {
        throw const GestopagoException('BACKEND_OUTDATED');
      }
      if (response.bodyBytes.length > 8 * 1024 * 1024) {
        throw const GestopagoException('INVALID_CATALOG');
      }
      final json = jsonDecode(utf8.decode(response.bodyBytes));
      if (json is! Map<String, dynamic>) {
        throw const GestopagoException('INVALID_CATALOG');
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw GestopagoException(
          json['error'] is String
              ? json['error'] as String
              : 'SERVICES_REQUEST_FAILED',
        );
      }
      return json;
    } on GestopagoException {
      rethrow;
    } on FormatException {
      throw GestopagoException(
        path.startsWith('auth/') ? 'INVALID_LOGIN_RESPONSE' : 'INVALID_CATALOG',
      );
    } on TimeoutException {
      throw const GestopagoException('SERVER_TIMEOUT');
    } catch (_) {
      throw const GestopagoException('NETWORK_ERROR');
    }
  }

  Future<String> solicitarCodigoInicioSesion(int userId, String email) async {
    final result = await _request(
      'auth/login-code',
      body: {'userId': userId, 'email': email},
    );
    final challenge = result['challengeId'];
    if (challenge is! String ||
        !RegExp(r'^[a-f0-9]{64}$').hasMatch(challenge)) {
      throw const GestopagoException('INVALID_LOGIN_RESPONSE');
    }
    return challenge;
  }

  Future<Map<String, dynamic>> solicitudDigital(
    int userId,
    String path, {
    Map<String, dynamic>? body,
    String? idempotencyKey,
  }) async {
    final token = _access[userId];
    if (token == null ||
        !token.startsWith('sga_') ||
        _servers[userId] != baseUrl ||
        !RegExp(
          r'^digital-orders(?:/[A-Za-z0-9/-]+)?(?:\?(?:filter=(?:all|incidents|completed)(?:&cursor=[A-Za-z0-9_-]+)?|cursor=[A-Za-z0-9_-]+))?$',
        ).hasMatch(path)) {
      throw const GestopagoException('DIGITAL_LOGIN_REQUIRED');
    }
    final version = _sessionVersion;
    final result = await _request(
      path,
      access: token,
      body: body,
      idempotencyKey: idempotencyKey,
    );
    if (version != _sessionVersion || _access[userId] != token) {
      throw const GestopagoException('SERVICES_UNAUTHORIZED');
    }
    return result;
  }

  Future<void> verificarInicioSesion({
    required int userId,
    required String email,
    required String challengeId,
    required String code,
  }) async {
    final sessionVersion = _sessionVersion;
    final result = await _request(
      'auth/verify-code',
      body: {'challengeId': challengeId, 'code': code},
    );
    if (sessionVersion != _sessionVersion) {
      throw const GestopagoException('SERVICES_UNAUTHORIZED');
    }
    final token = result['token'];
    if (result['userId'] != userId ||
        result['email'] != email.toLowerCase() ||
        result['scope'] != 'catalog:read' ||
        token is! String ||
        !RegExp(r'^sga_[a-f0-9]{64}$').hasMatch(token)) {
      throw const GestopagoException('ACCESS_USER_MISMATCH');
    }
    _access[userId] = token;
    if (BackendConfig.useServerStorage) AppBackend.token = token;
    _verifiedEmails[userId] = email.toLowerCase();
    _servers[userId] = baseUrl;
  }

  Future<void> revocarSesion(int? userId) async {
    final access = _access[userId];
    if (access == null || !access.startsWith('sga_')) return;
    await _revocar(access);
  }

  Future<void> _revocar(String access) async {
    try {
      await _request('auth/logout', access: access, body: {});
    } catch (_) {
      // El cierre local siempre continúa aunque el servidor esté desconectado.
    }
  }

  Future<void> activarAcceso(int userId, String value) async {
    final sessionVersion = _sessionVersion;
    final access = value.trim();
    if (!RegExp(r'^sgp_[a-f0-9]{64}$').hasMatch(access)) {
      throw const GestopagoException('SERVICES_UNAUTHORIZED');
    }
    final result = await _request('services/session', access: access);
    if (sessionVersion != _sessionVersion) {
      throw const GestopagoException('SERVICES_UNAUTHORIZED');
    }
    if (result['userId'] != userId || result['scope'] != 'catalog:read') {
      throw const GestopagoException('ACCESS_USER_MISMATCH');
    }
    _access[userId] = access;
    _verifiedEmails.remove(userId);
    _servers.remove(userId);
  }

  Future<Uint8List> obtenerLogo(int userId, int idServicio) async {
    if (idServicio < 1 || idServicio > 2147483647) {
      throw const GestopagoException('INVALID_SERVICE_ID');
    }
    final access = _access[userId];
    if (access == null) throw const GestopagoException('SERVICES_UNAUTHORIZED');
    final version = _sessionVersion;
    try {
      final base = Uri.parse(baseUrl.replaceFirst(RegExp(r'/$'), ''));
      if (!['http', 'https'].contains(base.scheme) ||
          base.host.isEmpty ||
          base.userInfo.isNotEmpty ||
          base.query.isNotEmpty ||
          base.fragment.isNotEmpty ||
          (kReleaseMode && base.scheme != 'https')) {
        throw const GestopagoException('INVALID_BACKEND_URL');
      }
      final response = await _client
          .get(
            Uri.parse('$base/services/logos/$idServicio.png'),
            headers: {'Authorization': 'Bearer $access', 'Accept': 'image/png'},
          )
          .timeout(const Duration(seconds: 20));
      if (version != _sessionVersion) {
        throw const GestopagoException('SERVICES_UNAUTHORIZED');
      }
      if (response.statusCode != 200 ||
          !esLogoServicioValido(response.bodyBytes)) {
        throw const GestopagoException('GESTOPAGO_LOGO_UNAVAILABLE');
      }
      return response.bodyBytes;
    } on GestopagoException {
      rethrow;
    } catch (_) {
      throw const GestopagoException('GESTOPAGO_LOGO_UNAVAILABLE');
    }
  }

  Future<CatalogoGestopago> obtenerCatalogo(int userId) async {
    // Sincroniza únicamente la copia guardada del backend; nunca ordena una actualización al proveedor.
    final current = _pending[userId];
    if (current != null) return current;
    final access = _access[userId];
    if (access == null) throw const GestopagoException('SERVICES_UNAUTHORIZED');
    final sessionVersion = _sessionVersion;
    final pending = () async {
      try {
        final result = await _request('services/catalog', access: access);
        if (sessionVersion != _sessionVersion) {
          throw const GestopagoException('SERVICES_UNAUTHORIZED');
        }
        return CatalogoGestopago.fromJson(result);
      } on GestopagoException catch (error) {
        if (sessionVersion == _sessionVersion &&
            _access[userId] == access &&
            (error.code == 'SERVICES_UNAUTHORIZED' ||
                error.code == 'SERVICES_FORBIDDEN')) {
          _access.remove(userId);
          _verifiedEmails.remove(userId);
          _servers.remove(userId);
        }
        rethrow;
      } catch (_) {
        throw const GestopagoException('INVALID_CATALOG');
      }
    }();
    _pending[userId] = pending;
    try {
      return await pending;
    } finally {
      if (identical(_pending[userId], pending)) _pending.remove(userId);
    }
  }

  void dispose() => _client.close();
}
