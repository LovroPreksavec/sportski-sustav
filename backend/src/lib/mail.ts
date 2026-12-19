import { readFileSync } from 'node:fs';
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';

export interface Mail { to: string; subject: string; text: string; html: string }

/** Zadnji poslani mailovi (u memoriji) – koriste ih testovi. */
export const outbox: Mail[] = [];

let transport: Transporter | null = null;
// Kratki rokovi: nedostupan SMTP (npr. blokiran port) ne smije satima držati otvorene veze.
const getTransport = () => (transport ??= config.smtpUrl
  ? nodemailer.createTransport({ url: config.smtpUrl, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 })
  : null);

export async function sendMail(mail: Mail): Promise<void> {
  outbox.push(mail);
  if (outbox.length > 50) outbox.shift();
  const t = getTransport();
  if (!t) {
    if (process.env.NODE_ENV !== 'test') console.log(`[mail] SMTP nije podešen – mail za ${mail.to} nije poslan:\n${mail.text}\n`);
    return;
  }
  await t.sendMail({ from: config.mailFrom, ...mail });
}

/**
 * Šalje mail u pozadini – HTTP odgovor ne čeka SMTP (spor ili nedostupan poslužitelj ne smije zaglaviti registraciju).
 * Ako slanje ne uspije, sadržaj (s poveznicom) ostaje u logu da ga administrator može proslijediti.
 */
export function queueMail(mail: Mail): void {
  sendMail(mail).catch((e: Error) => {
    console.error(`[mail] slanje za ${mail.to} nije uspjelo (${e.message}). Sadržaj:\n${mail.text}\n`);
  });
}

/** Javna adresa weba za poveznice u mailovima (nikad iz Host zaglavlja zahtjeva – to bi se dalo podmetnuti). */
export function publicBaseUrl(): string {
  if (config.appUrl) return config.appUrl.replace(/\/$/, '');
  if (config.appUrlFile) {
    try {
      const u = readFileSync(config.appUrlFile, 'utf8').trim();
      if (/^https?:\/\/\S+$/.test(u)) return u.replace(/\/$/, '');
    } catch { /* datoteka još ne postoji */ }
  }
  return `http://localhost:${config.port}`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const wrapHtml = (body: string) => `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;color:#0f172a">
  <h2 style="margin:0 0 12px">Teren<span style="color:#2563eb">Liga</span></h2>
${body}
</div>`;

export function deleteRequestMail(to: string, name: string, link: string): Mail {
  return {
    to,
    subject: 'Potvrdi brisanje računa – TerenLiga',
    text: `Bok ${name},\n\nzatraženo je brisanje tvog TerenLiga računa. Za konačno brisanje otvori poveznicu (vrijedi 1 sat):\n${link}\n\nAko nisi ti zatražio brisanje, zanemari ovaj mail i promijeni lozinku – račun ostaje kakav jest.`,
    html: wrapHtml(`  <p>Bok ${esc(name)},</p>
  <p>zatraženo je <strong>brisanje tvog računa</strong>. Za konačno brisanje otvori poveznicu i potvrdi:</p>
  <p><a href="${esc(link)}" style="display:inline-block;background:#dc2626;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">Obriši račun</a></p>
  <p style="font-size:13px;color:#5b6678">Poveznica vrijedi 1 sat. Ako nisi ti zatražio brisanje, zanemari ovaj mail – račun ostaje kakav jest.</p>`),
  };
}

export function accountDeletedMail(to: string, name: string): Mail {
  return {
    to,
    subject: 'Račun je obrisan – TerenLiga',
    text: `Bok ${name},\n\ntvoj TerenLiga račun je obrisan. Osobni podaci su uklonjeni, a tvoje buduće rezervacije otkazane.\n\nHvala što si koristio TerenLigu.`,
    html: wrapHtml(`  <p>Bok ${esc(name)},</p>
  <p>tvoj TerenLiga račun je <strong>obrisan</strong>. Osobni podaci su uklonjeni, a tvoje buduće rezervacije otkazane.</p>
  <p style="font-size:13px;color:#5b6678">Hvala što si koristio TerenLigu.</p>`),
  };
}

export function verificationMail(to: string, name: string, link: string): Mail {
  return {
    to,
    subject: 'Potvrdi svoju email adresu – TerenLiga',
    text: `Bok ${name},\n\npotvrdi svoju email adresu otvaranjem poveznice (vrijedi 24 sata):\n${link}\n\nAko nisi otvorio račun na TerenLigi, zanemari ovaj mail.`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;color:#0f172a">
  <h2 style="margin:0 0 12px">Teren<span style="color:#2563eb">Liga</span></h2>
  <p>Bok ${esc(name)},</p>
  <p>potvrdi svoju email adresu kako bi se mogao prijaviti:</p>
  <p><a href="${esc(link)}" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">Potvrdi email</a></p>
  <p style="font-size:13px;color:#5b6678">Poveznica vrijedi 24 sata. Ako gumb ne radi, kopiraj adresu u preglednik:<br>${esc(link)}</p>
  <p style="font-size:13px;color:#5b6678">Ako nisi otvorio račun na TerenLigi, zanemari ovaj mail.</p>
</div>`,
  };
}
