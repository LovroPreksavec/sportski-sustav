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

/** Datum i vrijeme u hrvatskom formatu i zoni (mailovi se čitaju izvan aplikacije). */
export function fmtWhen(d: Date | string | null, tz = 'Europe/Zagreb'): string {
  if (!d) return 'termin nije određen';
  return new Intl.DateTimeFormat('hr-HR', {
    timeZone: tz, weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(d));
}

export interface MatchInfo {
  leagueName: string; homeName: string; awayName: string; venueName: string | null; startsAt: string | Date | null;
}

const matchLines = (m: MatchInfo) =>
  `${m.homeName} – ${m.awayName}\n${m.leagueName}\nKada: ${fmtWhen(m.startsAt)}\nGdje: ${m.venueName ?? 'teren nije određen'}`;

const matchHtml = (m: MatchInfo) => `  <p style="font-size:17px;font-weight:700;margin:0 0 4px">${esc(m.homeName)} – ${esc(m.awayName)}</p>
  <p style="margin:0 0 12px;color:#5b6678">${esc(m.leagueName)}</p>
  <table style="font-size:15px"><tr><td style="padding:2px 12px 2px 0;color:#5b6678">Kada</td><td><strong>${esc(fmtWhen(m.startsAt))}</strong></td></tr>
  <tr><td style="padding:2px 12px 2px 0;color:#5b6678">Gdje</td><td><strong>${esc(m.venueName ?? 'teren nije određen')}</strong></td></tr></table>`;

/** Podsjetnik uoči utakmice. */
export function matchReminderMail(to: string, name: string, m: MatchInfo, hours: number): Mail {
  return {
    to,
    subject: `Podsjetnik: ${m.homeName} – ${m.awayName} (${fmtWhen(m.startsAt)})`,
    text: `Bok ${name},\n\npodsjećamo te na nadolazeću utakmicu za manje od ${hours} h:\n\n${matchLines(m)}\n\nVidimo se!`,
    html: wrapHtml(`  <p>Bok ${esc(name)},</p>
  <p>podsjećamo te na nadolazeću utakmicu (za manje od ${hours} h):</p>
${matchHtml(m)}`),
  };
}

/** Promjena termina ili dvorane/terena. */
export function matchChangedMail(to: string, name: string, m: MatchInfo, prev: { startsAt: string | Date | null; venueName: string | null }): Mail {
  const timeChanged = String(prev.startsAt ?? '') !== String(m.startsAt ?? '');
  const venueChanged = (prev.venueName ?? '') !== (m.venueName ?? '');
  const what = timeChanged && venueChanged ? 'termin i teren' : venueChanged ? 'teren' : 'termin';
  const prevText = `Prije: ${fmtWhen(prev.startsAt)} · ${prev.venueName ?? 'bez terena'}`;
  return {
    to,
    subject: `Promjena (${what}): ${m.homeName} – ${m.awayName}`,
    text: `Bok ${name},\n\npromijenjen je ${what} za tvoju utakmicu:\n\n${matchLines(m)}\n\n${prevText}`,
    html: wrapHtml(`  <p>Bok ${esc(name)},</p>
  <p>promijenjen je <strong>${esc(what)}</strong> za tvoju utakmicu:</p>
${matchHtml(m)}
  <p style="font-size:13px;color:#5b6678;margin-top:12px">${esc(prevText)}</p>`),
  };
}

/** Termin utakmice je prvi put određen. */
export function matchScheduledMail(to: string, name: string, m: MatchInfo): Mail {
  return {
    to,
    subject: `Termin je određen: ${m.homeName} – ${m.awayName}`,
    text: `Bok ${name},\n\nodređen je termin za tvoju utakmicu:\n\n${matchLines(m)}`,
    html: wrapHtml(`  <p>Bok ${esc(name)},</p>
  <p>određen je termin za tvoju utakmicu:</p>
${matchHtml(m)}`),
  };
}

/** Praćeni termin se oslobodio. */
export function slotFreeMail(to: string, name: string, venueName: string, when: string): Mail {
  return {
    to,
    subject: `Termin je slobodan: ${venueName}`,
    text: `Bok ${name},\n\noslobodio se termin koji pratiš:\n${venueName}, ${when}\n\nRezerviraj ga u aplikaciji prije drugih.`,
    html: wrapHtml(`  <p>Bok ${esc(name)},</p>
  <p>oslobodio se termin koji pratiš:</p>
  <p style="font-size:17px;font-weight:700">${esc(venueName)}<br><span style="font-weight:400;font-size:15px">${esc(when)}</span></p>
  <p style="font-size:13px;color:#5b6678">Rezerviraj ga u aplikaciji prije drugih.</p>`),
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

// --- Prijave ekipa na turnir ---

/** Organizatoru: stigla je nova prijava ekipe (sastav i potvrdu uplate pregledava u aplikaciji). */
export function applicationReceivedMail(to: string, name: string, teamName: string, leagueName: string): Mail {
  return {
    to,
    subject: `Nova prijava ekipe: ${teamName}`,
    text: `Bok ${name},\n\nekipa "${teamName}" prijavila se na natjecanje "${leagueName}".\n\nSastav i potvrdu uplate pregledaj u web aplikaciji: Lige → ${leagueName} → Prijave.`,
    html: wrapHtml(`  <p>Bok ${esc(name)},</p>
  <p>ekipa <strong>${esc(teamName)}</strong> prijavila se na natjecanje <strong>${esc(leagueName)}</strong>.</p>
  <p style="font-size:13px;color:#5b6678">Sastav i potvrdu uplate pregledaj u web aplikaciji: Lige → ${esc(leagueName)} → Prijave.</p>`),
  };
}

/** Prijavitelju: odluka organizatora o prijavi. */
export function applicationDecisionMail(
  to: string, name: string, teamName: string, leagueName: string, approved: boolean, note: string | null,
): Mail {
  const headline = approved
    ? `Ekipa "${teamName}" prihvaćena je na natjecanje "${leagueName}".`
    : `Prijava ekipe "${teamName}" na natjecanje "${leagueName}" nije prihvaćena.`;
  const extra = approved
    ? 'Kao kapetan možeš složiti sastav i formaciju u aplikaciji.'
    : 'Prijavu možeš ponoviti nakon dogovora s organizatorom.';
  return {
    to,
    subject: approved ? `Prijava prihvaćena: ${teamName}` : `Prijava nije prihvaćena: ${teamName}`,
    text: `Bok ${name},\n\n${headline}\n${note ? `\nPoruka organizatora: ${note}\n` : ''}\n${extra}`,
    html: wrapHtml(`  <p>Bok ${esc(name)},</p>
  <p style="font-size:17px;font-weight:700">${esc(headline)}</p>
  ${note ? `<p>Poruka organizatora: ${esc(note)}</p>` : ''}
  <p style="font-size:13px;color:#5b6678">${esc(extra)}</p>`),
  };
}
