export const maxLogoBytes = 1024 * 1024;
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export function validLogo(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 45 || bytes.length > maxLogoBytes ||
      !bytes.subarray(0, 8).equals(signature) || bytes.readUInt32BE(8) !== 13 ||
      bytes.toString('ascii', 12, 16) !== 'IHDR') return false;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > 4096 || height > 4096 || width * height > 4194304) return false;
  let offset = 8, hasData = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset), end = offset + length + 12;
    if (end > bytes.length) return false;
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') hasData = true;
    if (type === 'IEND') return hasData && length === 0 && end === bytes.length;
    offset = end;
  }
  return false;
}
