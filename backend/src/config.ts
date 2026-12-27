import 'dotenv/config';

const isProd = process.env.NODE_ENV === 'production';

if (isProd && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24)) {
  throw new Error('JWT_SECRET mora biti postavljen (min. 24 znaka) u produkciji.');
}

export const config = {
  port: Number(process.env.PORT ?? 4100),
  /** Sučelje na koje se veže API. U produkciji default 127.0.0.1 (dostupan samo lokalno/preko tunela), inače 0.0.0.0. */
  host: process.env.HOST || (isProd ? '127.0.0.1' : '0.0.0.0'),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/sportski_sustav',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
  /** Izgrađeni web (web/dist): ako je postavljen, API ga poslužuje na istom portu. */
  webDist: process.env.WEB_DIST || '',
  /** Iza reverse proxyja/tunela (npr. "loopback" ili "1"), da rate-limit vidi pravu IP adresu. */
  trustProxy: process.env.TRUST_PROXY || '',
  /** SMTP za slanje mailova, npr. smtps://korisnik:lozinka@smtp.gmail.com:465. Prazno = poveznica se samo ispiše u log. */
  smtpUrl: process.env.SMTP_URL || '',
  mailFrom: process.env.MAIL_FROM || 'TerenLiga <no-reply@terenliga.local>',
  /** Javna adresa web aplikacije (za poveznice u mailu). Ili APP_URL_FILE: datoteka s adresom (npr. promjenjiva domena tunela). */
  appUrl: process.env.APP_URL || '',
  appUrlFile: process.env.APP_URL_FILE || '',
  /** Podsjetnik na utakmicu: koliko sati unaprijed i koliko često se provjerava. REMINDERS=off isključuje. */
  remindersEnabled: (process.env.REMINDERS ?? '').toLowerCase() !== 'off',
  reminderHours: Number(process.env.REMINDER_HOURS ?? 24),
  reminderIntervalMin: Number(process.env.REMINDER_INTERVAL_MIN ?? 15),
  /** Captcha pri registraciji. CAPTCHA=off je isključuje (npr. za skripte nad lokalnom instancom). */
  captchaEnabled: (process.env.CAPTCHA ?? '').toLowerCase() !== 'off',
  /** Najviše novih računa po IP adresi u sat vremena (škola iza jednog NAT-a dijeli kvotu). */
  registerLimitPerHour: Number(process.env.REGISTER_LIMIT_PER_HOUR ?? 10),
  /** Najviše prijava ekipa koje jedan korisnik pošalje u sat vremena (na sva natjecanja zajedno). */
  applicationLimitPerHour: Number(process.env.APPLICATION_LIMIT_PER_HOUR ?? 10),
  isProd,
};
