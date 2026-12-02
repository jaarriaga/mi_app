import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'backend_config.dart';
import 'app_backend.dart';

class PaypalException implements Exception {
  final String code;
  const PaypalException(this.code);
}

/// Solo se construye a partir de una captura COMPLETED del backend.
class PaypalPayment {
  final String orderId;
  final String captureId;
  final String amount;
  final String currency;
  const PaypalPayment._(
    this.orderId,
    this.captureId,
    this.amount,
    this.currency,
  );
}

class PaypalService {
  static const currency = 'MXN';
  static String get baseUrl => BackendConfig.resolve(
    const String.fromEnvironment(
      'PAYPAL_BACKEND_URL',
      defaultValue: String.fromEnvironment('APP_BACKEND_URL'),
    ),
  );
  static Future<void> _save(int userId, Map<String, dynamic> checkout) async {
    if (!await (await SharedPreferences.getInstance()).setString(
      _key(userId),
      jsonEncode(checkout),
    )) {
      throw const PaypalException('STORAGE_ERROR');
    }
  }

  static String _key(int userId) => 'paypal_checkout_$userId';
  static Future<Map<String, dynamic>?> pending(int userId) async {
    final value = (await SharedPreferences.getInstance()).getString(
      _key(userId),
    );
    return value == null ? null : jsonDecode(value) as Map<String, dynamic>;
  }

  static Future<void> clear(int userId) async {
    if (!await (await SharedPreferences.getInstance()).remove(_key(userId))) {
      throw const PaypalException('STORAGE_ERROR');
    }
  }

  static Future<Map<String, dynamic>> _post(
    String path,
    Map<String, dynamic> checkout,
    Map<String, dynamic> body,
  ) async {
    try {
      final backend = Uri.parse(baseUrl.replaceFirst(RegExp(r'/$'), ''));
      if (!['http', 'https'].contains(backend.scheme) || backend.host.isEmpty) {
        throw const PaypalException('INVALID_BACKEND_URL');
      }
      final response = await http
          .post(
            Uri.parse('$backend/paypal/$path'),
            headers: {
              'Content-Type': 'application/json',
              'X-Checkout-Token': checkout['token'] as String,
              if (BackendConfig.useServerStorage && AppBackend.token != null)
                'Authorization': 'Bearer ${AppBackend.token}',
            },
            body: jsonEncode({...body, 'checkoutId': checkout['checkoutId']}),
          )
          .timeout(const Duration(seconds: 65));
      final result = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw PaypalException(result['error']?.toString() ?? 'PAYPAL_ERROR');
      }
      return result;
    } on PaypalException {
      rethrow;
    } catch (_) {
      throw const PaypalException('NETWORK_ERROR');
    }
  }

  static Future<Map<String, dynamic>> crearOrden(
    int userId,
    String amount,
    String signature,
  ) async {
    if (!RegExp(r'^\d{1,7}\.\d{2}$').hasMatch(amount) ||
        (double.tryParse(amount) ?? 0) <= 0) {
      throw const PaypalException('INVALID_AMOUNT');
    }
    var checkout = await pending(userId);
    if (checkout != null &&
        (checkout['amount'] != amount || checkout['signature'] != signature)) {
      throw const PaypalException('CART_CHANGED');
    }
    if (checkout == null) {
      final random = Random.secure();
      String hex(int count) => List.generate(
        count,
        (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
      ).join();
      final id = hex(16);
      checkout = {
        'checkoutId':
            '${id.substring(0, 8)}-${id.substring(8, 12)}-${id.substring(12, 16)}-${id.substring(16, 20)}-${id.substring(20)}',
        'token': hex(32),
        'amount': amount,
        'signature': signature,
      };
      // Guardar ANTES de enviar: un timeout reutiliza la misma orden.
      await _save(userId, checkout);
    }
    final result = await _post('create-order', checkout, {
      'amount': amount,
      'currency': currency,
    });
    final url = Uri.tryParse(result['approvalUrl']?.toString() ?? '');
    if (result['orderId'] is! String ||
        (result['orderId'] as String).isEmpty ||
        url == null ||
        url.scheme != 'https' ||
        url.userInfo.isNotEmpty ||
        !['www.sandbox.paypal.com', 'www.paypal.com'].contains(url.host)) {
      throw const PaypalException('INVALID_RESPONSE');
    }
    checkout.addAll(result);
    await _save(userId, checkout);
    return checkout;
  }

  static Future<PaypalPayment> capturarOrden(
    Map<String, dynamic> checkout,
  ) async {
    final result = await _post('capture-order', checkout, {
      'orderId': checkout['orderId'],
    });
    if (result['status'] != 'COMPLETED' ||
        result['orderId'] != checkout['orderId'] ||
        result['captureId'] is! String ||
        (result['captureId'] as String).isEmpty ||
        result['amount'] != checkout['amount'] ||
        result['currency'] != currency) {
      throw const PaypalException('INVALID_RESPONSE');
    }
    return PaypalPayment._(
      result['orderId'] as String,
      result['captureId'] as String,
      result['amount'] as String,
      currency,
    );
  }

  static Future<void> cancelarOrden(
    int userId,
    Map<String, dynamic> checkout,
  ) async {
    final result = await _post('cancel-order', checkout, {
      'orderId': checkout['orderId'],
    });
    if (result['status'] != 'CANCELLED') {
      throw const PaypalException('INVALID_RESPONSE');
    }
    await clear(userId);
  }
}
