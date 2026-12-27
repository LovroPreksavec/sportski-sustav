// Pomoćno za utakmice izvan turnira (web).

/** Lokacija preglednika (traži dopuštenje). Poslužitelj je zaokruži na ~1 km. */
export function locate(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Preglednik ne podržava lokaciju.')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => reject(new Error(e.code === e.PERMISSION_DENIED
        ? 'Lokacija nije dopuštena. Dopusti je u postavkama preglednika za ovu stranicu.'
        : 'Lokacija trenutno nije dostupna.')),
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 },
    );
  });
}

export const RADII = [2, 5, 10, 25] as const;
