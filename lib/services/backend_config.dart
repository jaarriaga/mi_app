import 'package:flutter/foundation.dart';

class BackendConfig {
  static const useServerStorage = bool.fromEnvironment(
    'USE_BACKEND_STORAGE',
    defaultValue: kIsWeb,
  );
  static String resolve(String configured) {
    final page = Uri.base;
    final value = configured.isNotEmpty
        ? configured
        : kIsWeb
        ? (const bool.fromEnvironment('dart.vm.product')
              ? page.origin
              : 'http://localhost:3000')
        : 'http://10.0.2.2:3000';
    final url = Uri.parse(value);
    if (!const {'https', 'http'}.contains(url.scheme) ||
        url.host.isEmpty ||
        url.userInfo.isNotEmpty ||
        url.hasQuery ||
        url.hasFragment) {
      throw StateError('URL del backend inválida');
    }
    if (kIsWeb &&
        page.scheme == 'https' &&
        (url.scheme != 'https' ||
            const {'localhost', '127.0.0.1', '10.0.2.2'}.contains(url.host))) {
      throw StateError(
        'La aplicación publicada necesita un backend HTTPS público',
      );
    }
    return value.replaceFirst(RegExp(r'/$'), '');
  }

  static String get baseUrl => resolve(
    const String.fromEnvironment(
      'APP_BACKEND_URL',
      defaultValue: String.fromEnvironment(
        'SERVICES_BACKEND_URL',
        defaultValue: String.fromEnvironment('PAYPAL_BACKEND_URL'),
      ),
    ),
  );
}
