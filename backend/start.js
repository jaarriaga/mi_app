import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Node 22.13 no usa automáticamente los certificados raíz de Windows.
// Agregar los certificados ya confiables del sistema conserva la validación TLS.
const env = { ...process.env };
if (process.platform === 'win32' && !env.NODE_EXTRA_CA_CERTS) {
  const directory = fileURLToPath(new URL('./data/', import.meta.url));
  mkdirSync(directory, { recursive: true });
  const certificateFile = fileURLToPath(new URL('./data/windows-ca.pem', import.meta.url));
  const script = `
    $ErrorActionPreference = 'Stop'
    $taskRoots = @(Get-ChildItem Cert:\\CurrentUser\\Root; Get-ChildItem Cert:\\LocalMachine\\Root)
    $taskPem = ($taskRoots | ForEach-Object {
      "-----BEGIN CERTIFICATE-----\n" +
      [Convert]::ToBase64String($_.RawData, [Base64FormattingOptions]::InsertLineBreaks) +
      "\n-----END CERTIFICATE-----"
    }) -join "\n"
    [IO.File]::WriteAllText($env:PAYPAL_CA_OUTPUT, $taskPem)
  `;
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...env, PAYPAL_CA_OUTPUT: certificateFile },
    });
    env.NODE_EXTRA_CA_CERTS = certificateFile;
    console.log('HTTPS: certificados de confianza de Windows habilitados.');
  } catch {
    console.error('No se pudieron leer los certificados de Windows. Revisa la configuración HTTPS de Node.');
    process.exit(1);
  }
}

// Both opt-in processes reuse the same Windows trust configuration. The default remains the web server.
const entry = process.argv[2] === 'catalog-worker' ? './scripts/catalog_worker.js'
  : process.argv[2] === 'neon-check' ? './scripts/neon_check.js'
  : process.argv[2] === 'postgres-live-check' ? './testing/postgres_live_check.js'
  : process.argv[2] === 'catalog-status' ? './scripts/catalog_status.js'
  : process.argv[2] === 'postgres-import' ? './scripts/postgres_import.js' : './server.js';
const child = spawn(process.execPath, [fileURLToPath(new URL(entry, import.meta.url)),...process.argv.slice(3)], {
  env, windowsHide: true, stdio: 'inherit',
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', () => { console.error('No se pudo iniciar el backend.'); process.exitCode = 1; });
child.on('exit', (code, signal) => process.exit(code ?? (signal === 'SIGINT' ? 0 : 1)));
