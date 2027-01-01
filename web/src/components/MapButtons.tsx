import { mapLinks } from '../maps';
import { usePrefs } from '../prefs';

/** Gumbi za otvaranje mjesta u kartama koje je korisnik odabrao u Postavkama. `url`: vlastita poveznica umjesto pretrage na Google Mapsu. */
export function MapButtons({ place, url }: { place: string; url?: string | null }) {
  const { maps } = usePrefs();
  const links = mapLinks(place);
  return (
    <>
      {(maps !== 'apple' || url) && <a className="btn sm" href={url || links.google} target="_blank" rel="noopener noreferrer">Google Maps</a>}
      {maps !== 'google' && <a className="btn sm" href={links.apple} target="_blank" rel="noopener noreferrer">Apple Karte</a>}
    </>
  );
}
