import type { SVGProps } from 'react';

/** SVG ikone (stroke, 24×24, boja = currentColor). */
const PATHS = {
  home: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" /></>,
  calendar: <><rect x="3" y="4.5" width="18" height="16.5" rx="2" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" /><path d="M7.5 13.5h2M11 13.5h2M14.5 13.5h2M7.5 17h2M11 17h2" /></>,
  trophy: <><path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" /><path d="M7 6H4.5v1.5A3.5 3.5 0 0 0 7.6 11M17 6h2.5v1.5a3.5 3.5 0 0 1-3.1 3.5" /><path d="M12 14v3.5M8.5 21h7M9.5 21l.5-3.5h4l.5 3.5" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8" /></>,
  pin: <><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  toolbox: <><rect x="2.5" y="8" width="19" height="12" rx="2" /><path d="M8.5 8V5.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5V8" /><path d="M2.5 13h19M9.5 11.5v3M14.5 11.5v3" /></>,
  key: <><circle cx="8" cy="15" r="4.5" /><path d="m11.2 11.8 9.3-9.3M17 6l2.5 2.5M14.5 8.5l2 2" /></>,
  palette: <><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3Z" /><circle cx="7.5" cy="11" r="1.2" fill="currentColor" stroke="none" /><circle cx="10.5" cy="7" r="1.2" fill="currentColor" stroke="none" /><circle cx="15" cy="7.5" r="1.2" fill="currentColor" stroke="none" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  checkCircle: <><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></>,
  alert: <><path d="M10.3 3.9 2.4 17.6A2 2 0 0 0 4.1 20.6h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4.5M12 17h.01" /></>,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  printer: <><path d="M6 9V3h12v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M6 14h12v7H6z" /></>,
  eye: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.9 3.9M6.6 6.6C3.7 8.5 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" /></>,
  mail: <><rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
  edit: <><path d="M4 20h4L19 9a2.1 2.1 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></>,
  trash: <><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M5.5 6l1 14a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1l1-14" /><path d="M10 11v6M14 11v6" /></>,
  coins: <><ellipse cx="9" cy="6" rx="6.5" ry="3" /><path d="M2.5 6v5c0 1.7 2.9 3 6.5 3s6.5-1.3 6.5-3V6" /><path d="M2.5 11v5c0 1.7 2.9 3 6.5 3 1 0 2-.1 2.8-.3" /><circle cx="17" cy="16" r="4.5" /><path d="M17 14v4M15.6 15.2h2.1M16.3 16.8h2" /></>,
  bell: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>,
  share: <><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4" /></>,
  locate: <><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5M21 12H9" /></>,
  // Tijek utakmice: gol, asistencija i tablica učinka.
  ball: <><circle cx="12" cy="12" r="9" /><path d="m12 7.2 4.4 3.2-1.7 5.2H9.3L7.6 10.4z" /><path d="M12 3v4.2M3.3 9.4l4.3 1M20.7 9.4l-4.3 1M6.7 19.7l2.6-4.1M17.3 19.7l-2.6-4.1" /></>,
  assist: <><circle cx="17.5" cy="16.5" r="3.5" /><path d="M4 6.5c0 6 4.4 9.3 9.8 10" /><path d="M4 11.5v-5h5" /></>,
  chart: <><path d="M4 4v16h16" /><path d="M8 17v-5M12.5 17V8M17 17v-7" /></>,
  // Formati i preglednost turnira: ždrijeb, poveznica, lokot.
  bracket: <><path d="M3 5h4a2 2 0 0 1 2 2v10a2 2 0 0 0 2 2h2" /><path d="M3 19h4" /><path d="M13 12h3M16 12h5" /><circle cx="19.5" cy="12" r="1.5" /></>,
  link: <><path d="M10 13a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7L11.2 6" /><path d="M14 11a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7L12.8 18" /></>,
  lock: <><rect x="4.5" y="10" width="15" height="10.5" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /><path d="M12 14v3" /></>,
  // Nova captcha.
  refresh: <><path d="M20 11.5A8 8 0 1 1 17.7 6" /><path d="M20 3.5V9h-5.5" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.8" /><path d="m21 16-5-5-9 9" /></>,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false" {...rest}>
      {PATHS[name]}
    </svg>
  );
}

/**
 * Logo TerenLiga: crtani igrač podiže pehar. Boje su stalne i ne prate temu ni
 * vlastite boje korisnika. Isti crtež: public/favicon.svg, public/logo.svg i mobitel.
 */
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden focusable="false">
      <rect width="64" height="64" rx="15" fill="#2563eb" />
      <g stroke="#14213d" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 53 13 41 22 27M42 53l9-12-9-14" fill="none" strokeWidth={10} />
        <path d="M17 64V54a8 8 0 0 1 8-8h14a8 8 0 0 1 8 8v10Z" fill="#fff" strokeWidth={2.5} />
        <path d="M22 53 13 41 22 27M42 53l9-12-9-14" fill="none" stroke="#fff" strokeWidth={5.5} />
        <path d="m26.5 48 5.5 8 5.5-8" fill="none" stroke="#fbbf24" strokeWidth={2.5} />
        <circle cx="32" cy="58.5" r="2.8" fill="#fbbf24" strokeWidth={1.5} />
        <circle cx="32" cy="41" r="8.5" fill="#a9673f" strokeWidth={2.5} />
        <path d="M23.5 39.5C23 34 27 31.8 32 31.8s9 2.2 8.5 7.7c-2-2.8-4.5-3.5-8.5-3.5s-6.5.7-8.5 3.5Z" fill="#14213d" strokeWidth={1} />
        <path d="M27.3 40.5q1.3-1.6 2.6 0M34.1 40.5q1.3-1.6 2.6 0" fill="none" strokeWidth={1.3} />
        <path d="M28 43h8c0 2.8-1.6 4.3-4 4.3S28 45.8 28 43Z" fill="#fff" strokeWidth={1.2} />
        <path d="M21 8c-10-2-9 10 3 10M43 8c10-2 9 10-3 10" fill="none" strokeWidth={6} />
        <path d="M21 8c-10-2-9 10 3 10M43 8c10-2 9 10-3 10" fill="none" stroke="#fbbf24" strokeWidth={2.5} />
        <path d="M19.5 4h25c0 10-3 16-9 18v2h4v4h-15v-4h4v-2c-6-2-9-8-9-18Z" fill="#fbbf24" strokeWidth={2.5} />
        <path d="M24.5 8c.3 4 1.2 6.5 3 8.5" fill="none" stroke="#fff" strokeWidth={2.2} />
        <circle cx="22" cy="27" r="3.3" fill="#a9673f" strokeWidth={2} />
        <circle cx="42" cy="27" r="3.3" fill="#a9673f" strokeWidth={2} />
      </g>
    </svg>
  );
}

export function Brand() {
  return <div className="brand"><Logo /><span>Teren<span className="brand-accent">Liga</span></span></div>;
}
