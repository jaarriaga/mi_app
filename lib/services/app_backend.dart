import 'dart:convert';

import 'package:http/http.dart' as http;

import 'backend_config.dart';

class AppBackendException implements Exception {
  final String code;
  const AppBackendException(this.code);
  @override
  String toString() => switch (code) {
    'NETWORK_ERROR' => 'No se pudo conectar al servidor. Revisa la URL del backend y los permisos CORS.',
    'APP_INVALID_CREDENTIALS' => 'Correo o contraseña incorrectos.',
    'APP_EMAIL_EXISTS' || 'APP_DATA_CONFLICT' =>
      'Ese dato ya está registrado o tiene pedidos asociados.',
    'APP_STOCK_CHANGED' => 'El stock cambió. Actualiza el carrito.',
    'APP_FORBIDDEN' => 'No tienes permisos de administrador.',
    'APP_PAYMENT_NOT_VERIFIED' || 'APP_CART_CHANGED' =>
      'El pago o el carrito requieren revisión. Conserva tu comprobante.',
    'SERVICES_UNAUTHORIZED' || 'APP_PASSWORD_LOGIN_REQUIRED' =>
      'Inicia sesión de nuevo y verifica el código por correo.',
    'LOGIN_MAIL_FAILED' || 'LOGIN_MAIL_NOT_CONFIGURED' => 'El servidor no pudo enviar el correo. Revisa su configuración de correo.',
    'LOGIN_INVALID_CODE' =>
      'Código incorrecto, vencido o agotado. Solicita otro.',
    'LOGIN_RATE_LIMIT' => 'Espera un minuto antes de volver a intentarlo.',
    'APP_INVALID_PASSWORD' => 'La contraseña debe tener entre 8 y 128 caracteres, mayúscula, minúscula y número.',
    'APP_INVALID_INPUT' ||
    'APP_INVALID_EMAIL' => 'Revisa los datos del formulario.',
    _ => 'No se pudo completar la solicitud ($code).',
  };
}

class AppBackend {
  static http.Client client = http.Client();
  static String? token;
  static Future<Map<String, dynamic>> request(
    String path, {
    Map<String, dynamic>? body,
    bool public = false,
  }) async {
    final current = token;
    if (!public && current == null) {
      throw const AppBackendException('SERVICES_UNAUTHORIZED');
    }
    http.Response response;
    try {
      final url = Uri.parse('${BackendConfig.baseUrl}/app/$path');
      final headers = {
        'Content-Type': 'application/json',
        if (current != null && !public) 'Authorization': 'Bearer $current',
      };
      response =
          await (body == null
                  ? client.get(url, headers: headers)
                  : client.post(url, headers: headers, body: jsonEncode(body)))
              .timeout(const Duration(seconds: 30));
    } catch (_) {
      throw const AppBackendException('NETWORK_ERROR');
    }
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw AppBackendException(
        data['error'] as String? ?? 'APP_REQUEST_FAILED',
      );
    }
    if (!public && token != current) {
      throw const AppBackendException('SERVICES_UNAUTHORIZED');
    }
    return data;
  }

  static Future<dynamic> rpc(
    String op, [
    Map<String, dynamic> args = const {},
  ]) async => (await request('rpc/$op', body: args))['result'];
  static Future<List<Map<String, dynamic>>> rows(
    String op, [
    Map<String, dynamic> args = const {},
  ]) async => (await rpc(op, args) as List)
      .map((r) => Map<String, dynamic>.from(r as Map))
      .toList();
  static Future<Map<String, dynamic>?> row(
    String op, [
    Map<String, dynamic> args = const {},
  ]) async {
    final result = await rpc(op, args);
    return result == null ? null : Map<String, dynamic>.from(result as Map);
  }

  static Future<int> integer(
    String op, [
    Map<String, dynamic> args = const {},
  ]) async => (await rpc(op, args) as num).toInt();
  static Future<void> action(
    String op, [
    Map<String, dynamic> args = const {},
  ]) async {
    await rpc(op, args);
  }
}
