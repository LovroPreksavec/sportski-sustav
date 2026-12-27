/**
 * Najpoznatiji servisi za jednokratne ("10-minutne") email adrese. Takvom adresom se račun potvrdi
 * bez ikakvog traga, pa su omiljene za masovno otvaranje lažnih računa.
 * Popis nije potpun i ne može biti – to je dodatna prepreka uz captchu i ograničenje po IP-u.
 */
const DISPOSABLE = new Set([
  '10minutemail.com', '10minutemail.net', '1secmail.com', '1secmail.net', '1secmail.org', 'burnermail.io',
  'discard.email', 'dispostable.com', 'emailondeck.com', 'fakeinbox.com', 'getnada.com', 'grr.la',
  'guerrillamail.biz', 'guerrillamail.com', 'guerrillamail.de', 'guerrillamail.info', 'guerrillamail.net',
  'guerrillamail.org', 'guerrillamailblock.com', 'mailcatch.com', 'maildrop.cc', 'mailinator.com',
  'mailinator.net', 'mailnesia.com', 'mintemail.com', 'moakt.com', 'mohmal.com', 'mytemp.email',
  'sharklasers.com', 'spamgourmet.com', 'temp-mail.io', 'temp-mail.org', 'tempail.com', 'tempmail.com',
  'tempmail.dev', 'tempmail.net', 'tempmailo.com', 'tempr.email', 'throwawaymail.com', 'tmpmail.net',
  'tmpmail.org', 'trashmail.com', 'trashmail.de', 'trashmail.net', 'yopmail.com', 'yopmail.fr', 'yopmail.net',
]);

/** Je li adresa na poznatom servisu za jednokratne adrese (uključujući poddomene, npr. x.mailinator.com). */
export function isDisposableEmail(email: string): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  const parts = domain.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    if (DISPOSABLE.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}
