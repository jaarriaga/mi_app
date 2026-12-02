import 'dart:typed_data';

const maxServicioLogoBytes = 1024 * 1024;
bool esLogoServicioValido(Uint8List bytes) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 45 || bytes.length > maxServicioLogoBytes) return false;
  for (var i = 0; i < signature.length; i++) {
    if (bytes[i] != signature[i]) return false;
  }
  final view = ByteData.sublistView(bytes);
  if (view.getUint32(8) != 13 ||
      String.fromCharCodes(bytes.sublist(12, 16)) != 'IHDR') {
    return false;
  }
  final width = view.getUint32(16), height = view.getUint32(20);
  if (width == 0 ||
      height == 0 ||
      width > 4096 ||
      height > 4096 ||
      width * height > 4194304) {
    return false;
  }
  var offset = 8, hasData = false;
  while (offset + 12 <= bytes.length) {
    final length = view.getUint32(offset), end = offset + length + 12;
    if (end > bytes.length) return false;
    final type = String.fromCharCodes(bytes.sublist(offset + 4, offset + 8));
    if (type == 'IDAT') hasData = true;
    if (type == 'IEND') return hasData && length == 0 && end == bytes.length;
    offset = end;
  }
  return false;
}

class ServicioLogoGuardado {
  final Uint8List bytes;
  final DateTime actualizadoEn;
  const ServicioLogoGuardado(this.bytes, this.actualizadoEn);
}
