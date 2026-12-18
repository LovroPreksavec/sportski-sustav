/** Pretvara [start, end) u Postgres tstzrange literal. */
export function toRange(start: Date | string, end: Date | string): string {
  return `[${new Date(start).toISOString()},${new Date(end).toISOString()})`;
}

/** Parsira tstzrange tekst (npr. `["2026-01-01 10:00:00+00","2026-01-01 11:00:00+00")`). */
export function parseRange(text: string): { start: string; end: string } {
  const m = /^[\[(]"?([^",]+)"?,\s*"?([^",)\]]+)"?[\])]$/.exec(text);
  if (!m) throw new Error(`Neispravan raspon: ${text}`);
  return { start: new Date(m[1]).toISOString(), end: new Date(m[2]).toISOString() };
}
