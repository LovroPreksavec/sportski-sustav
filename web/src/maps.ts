/** Karte: poveznice za otvaranje mjesta u Google Maps i Apple Kartama te ugrađeni prikaz (bez API ključa). */
export const mapLinks = (place: string) => {
  const q = encodeURIComponent(place);
  return {
    google: `https://www.google.com/maps/search/?api=1&query=${q}`,
    apple: `https://maps.apple.com/?q=${q}`,
    embed: `https://www.google.com/maps?q=${q}&output=embed`,
  };
};
