import nodemailer from 'nodemailer';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lookup } from 'node:dns/promises';
import { GestopagoError } from './gestopago_error.js';
import { createAppMailer } from './app_mail.js';

// Reutilizar la configuración local existente sin copiar ni registrar secretos.
// En despliegues, configurar SMTP_USERNAME y SMTP_PASSWORD en el servidor.
export function createLoginMailer({ env = process.env, transportFactory = nodemailer.createTransport,
  fetchImpl = fetch,
  resolveHost = hostname => lookup(hostname, { family: 4 }),
  logger = event => console.warn(JSON.stringify(event)),
  readLocal = () => {
    const file = fileURLToPath(new URL('../../../app_config.local.json', import.meta.url));
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  },
} = {}) {
  return async (email, code) => {
    if(['resend','apps_script'].includes(env.MAIL_TRANSPORT)){
      return createAppMailer({env,fetchImpl})(email,'Código de verificación',`Tu código de verificación es: ${code}. Vence en 5 minutos. Si no lo solicitaste, ignora este mensaje.`);
    }
    let username = env.SMTP_USERNAME, password = env.SMTP_PASSWORD;
    if (!username && !password && env.NODE_ENV !== 'production') {
      try {
        const local = readLocal();
        username = local.SMTP_USERNAME; password = local.SMTP_PASSWORD;
      } catch { throw new GestopagoError(503, 'LOGIN_MAIL_NOT_CONFIGURED'); }
    }
    if (typeof username !== 'string' || !username || typeof password !== 'string' || !password) {
      throw new GestopagoError(503, 'LOGIN_MAIL_NOT_CONFIGURED');
    }
    let transport;
    try {
      // La resolución por IPv4 y STARTTLS coincide con la conexión verificada
      // en este equipo. No usar el preset Gmail: sobrescribe el puerto con 465.
      const { address } = await resolveHost('smtp.gmail.com');
      transport = transportFactory({ host: address, port: 587, secure: false, requireTLS: true,
        tls: { servername: 'smtp.gmail.com', rejectUnauthorized: true },
        auth: { user: username, pass: password },
        connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 20000,
        disableFileAccess: true, disableUrlAccess: true, logger: false, debug: false });
      await transport.sendMail({ from: { name: 'Mi App', address: username }, to: email,
        subject: 'Código para iniciar sesión',
        text: `Tu código para iniciar sesión es: ${code}. Vence en 5 minutos. Si no intentaste iniciar sesión, ignora este mensaje.`,
        html: `<html><body style="font-family:Arial,sans-serif;padding:20px"><h2>Código para iniciar sesión</h2><p>Ingresa este código en la aplicación:</p><p style="font-size:28px;font-weight:bold">${code}</p><p>Vence en 5 minutos. Si no intentaste iniciar sesión, ignora este mensaje.</p></body></html>`,
      });
    } catch (error) {
      const safeCodes = ['ETIMEDOUT', 'EAUTH', 'ESOCKET', 'EDNS', 'ECONNECTION', 'ETLS'];
      logger({ module: 'login', event: 'mail_failed', code: safeCodes.includes(error.code) ? error.code : 'SMTP_FAILED',
        smtpStatus: Number.isInteger(error.responseCode) ? error.responseCode : null });
      throw new GestopagoError(502, 'LOGIN_MAIL_FAILED');
    }
    finally { transport?.close?.(); }
  };
}
