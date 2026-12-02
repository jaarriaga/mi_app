import 'package:flutter/material.dart';

import '../services/app_backend.dart';
import '../services/gestopago_service.dart';

Future<bool> confirmServerPurchase(BuildContext context) async {
  final profile = await AppBackend.request('profile');
  if (!context.mounted) return false;
  return await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (_) => _Confirmation(profile: profile),
      ) ??
      false;
}

class _Confirmation extends StatefulWidget {
  final Map<String, dynamic> profile;
  const _Confirmation({required this.profile});
  @override
  State<_Confirmation> createState() => _ConfirmationState();
}

class _ConfirmationState extends State<_Confirmation> {
  final password = TextEditingController(), code = TextEditingController();
  String? challenge, error;
  bool busy = false;
  @override
  void dispose() {
    password.dispose();
    code.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (challenge == null) {
        final login = await AppBackend.request(
          'auth/login',
          public: true,
          body: {'correo': widget.profile['correo'], 'password': password.text},
        );
        if (mounted) setState(() => challenge = login['challengeId'] as String);
        password.clear();
      } else {
        final service = GestopagoService();
        try {
          await service.verificarInicioSesion(
            userId: widget.profile['id'] as int,
            email: widget.profile['correo'] as String,
            challengeId: challenge!,
            code: code.text.trim(),
          );
        } finally {
          service.dispose();
        }
        if (mounted) Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) {
        setState(
          () => error = e is GestopagoException ? e.mensaje : e.toString(),
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Confirmar identidad'),
    content: SizedBox(
      width: 400,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            challenge == null
                ? 'Confirma tu contraseña para autorizar esta compra.'
                : 'Introduce el código enviado a tu correo.',
          ),
          TextField(
            controller: challenge == null ? password : code,
            obscureText: challenge == null,
            keyboardType: challenge == null
                ? TextInputType.visiblePassword
                : TextInputType.number,
            decoration: InputDecoration(
              labelText: challenge == null
                  ? 'Contraseña'
                  : 'Código de verificación',
            ),
            onSubmitted: (_) {
              if (!busy) submit();
            },
          ),
          if (error != null) Text(error!),
          if (busy) const LinearProgressIndicator(),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: busy ? null : () => Navigator.pop(context, false),
        child: const Text('Cancelar'),
      ),
      FilledButton(
        onPressed: busy ? null : submit,
        child: Text(challenge == null ? 'Enviar código' : 'Confirmar'),
      ),
    ],
  );
}
