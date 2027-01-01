import { Text, View } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import type { ReactNode } from 'react';
import { useTheme } from './theme';

/** SVG ikone (stroke, 24×24) – iste kao u web aplikaciji. */
const PATHS = {
  home: <><Path d="M3 10.5 12 3l9 7.5" /><Path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" /></>,
  qr: <><Rect x="3" y="3" width="7" height="7" rx="1" /><Rect x="14" y="3" width="7" height="7" rx="1" /><Rect x="3" y="14" width="7" height="7" rx="1" /><Path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h4v4h-4M6.5 6.5h.01M17.5 6.5h.01M6.5 17.5h.01" /></>,
  ball: <><Circle cx="12" cy="12" r="9" /><Path d="m12 7.5 4.3 3.1-1.6 5h-5.4l-1.6-5L12 7.5Z" /><Path d="M12 3v4.5M16.3 10.6l4.3-1.4M14.7 15.6l2.6 3.7M9.3 15.6l-2.6 3.7M7.7 10.6 3.4 9.2" /></>,
  toolbox: <><Rect x="2.5" y="8" width="19" height="12" rx="2" /><Path d="M8.5 8V5.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5V8" /><Path d="M2.5 13h19M9.5 11.5v3M14.5 11.5v3" /></>,
  user: <><Circle cx="12" cy="8" r="4" /><Path d="M4 21a8 8 0 0 1 16 0" /></>,
  check: <Path d="m4.5 12.5 5 5 10-11" />,
  checkCircle: <><Circle cx="12" cy="12" r="9" /><Path d="m8 12.5 3 3 5-6" /></>,
  clock: <><Circle cx="12" cy="12" r="9" /><Path d="M12 7v5l3 2" /></>,
  bell: <><Path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><Path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>,
  eye: <><Path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><Circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><Path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.9 3.9M6.6 6.6C3.7 8.5 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6" /><Path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" /></>,
  mail: <><Rect x="2.5" y="5" width="19" height="14" rx="2" /><Path d="m3 7 9 6 9-6" /></>,
  arrowRight: <Path d="M5 12h14M13 6l6 6-6 6" />,
  trophy: <><Path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" /><Path d="M7 6H4.5v1.5A3.5 3.5 0 0 0 7.6 11M17 6h2.5v1.5a3.5 3.5 0 0 1-3.1 3.5" /><Path d="M12 14v3.5M8.5 21h7M9.5 21l.5-3.5h4l.5 3.5" /></>,
  pin: <><Path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" /><Circle cx="12" cy="9.5" r="2.5" /></>,
  // Tijek utakmice: asistencija (dodavanje prema lopti) i tablica učinka.
  assist: <><Circle cx="17.5" cy="16.5" r="3.5" /><Path d="M4 6.5c0 6 4.4 9.3 9.8 10" /><Path d="M4 11.5v-5h5" /></>,
  edit: <><Path d="M4 20h4L19 9a2.1 2.1 0 0 0-4-4L4 16v4Z" /><Path d="m13.5 6.5 4 4" /></>,
  trash: <><Path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M5.5 6l1 14a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1l1-14" /><Path d="M10 11v6M14 11v6" /></>,
  share: <><Circle cx="18" cy="5" r="2.5" /><Circle cx="6" cy="12" r="2.5" /><Circle cx="18" cy="19" r="2.5" /><Path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4" /></>,
  locate: <><Circle cx="12" cy="12" r="7" /><Circle cx="12" cy="12" r="2.5" /><Path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>,
  plus: <Path d="M12 5v14M5 12h14" />,
  users: <><Circle cx="9" cy="8" r="3.5" /><Path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><Path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8" /></>,
  calendar: <><Rect x="3" y="4.5" width="18" height="16.5" rx="2" /><Path d="M3 9.5h18M8 2.5v4M16 2.5v4" /></>,
  chart: <><Path d="M4 4v16h16" /><Path d="M8 17v-5M12.5 17V8M17 17v-7" /></>,
  close: <Path d="M6 6l12 12M18 6 6 18" />,
  // Nova captcha.
  refresh: <><Path d="M20 11.5A8 8 0 1 1 17.7 6" /><Path d="M20 3.5V9h-5.5" /></>,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const { p } = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color ?? p.text}
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name]}
    </Svg>
  );
}

/** Logo TerenLiga – isti crtež kao na webu (igrač podiže pehar), stalnih boja. */
export function Logo({ size = 44 }: { size?: number }) {
  const gold = '#fbbf24';
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Rect width="64" height="64" rx="15" fill="#2563eb" />
      <G stroke="#14213d" strokeLinecap="round" strokeLinejoin="round">
        <Path d="M22 53 13 41 22 27M42 53l9-12-9-14" fill="none" strokeWidth={10} />
        <Path d="M17 64V54a8 8 0 0 1 8-8h14a8 8 0 0 1 8 8v10Z" fill="#fff" strokeWidth={2.5} />
        <Path d="M22 53 13 41 22 27M42 53l9-12-9-14" fill="none" stroke="#fff" strokeWidth={5.5} />
        <Path d="m26.5 48 5.5 8 5.5-8" fill="none" stroke={gold} strokeWidth={2.5} />
        <Circle cx="32" cy="58.5" r="2.8" fill={gold} strokeWidth={1.5} />
        <Circle cx="32" cy="41" r="8.5" fill="#a9673f" strokeWidth={2.5} />
        <Path d="M23.5 39.5C23 34 27 31.8 32 31.8s9 2.2 8.5 7.7c-2-2.8-4.5-3.5-8.5-3.5s-6.5.7-8.5 3.5Z" fill="#14213d" strokeWidth={1} />
        <Path d="M27.3 40.5q1.3-1.6 2.6 0M34.1 40.5q1.3-1.6 2.6 0" fill="none" strokeWidth={1.3} />
        <Path d="M28 43h8c0 2.8-1.6 4.3-4 4.3S28 45.8 28 43Z" fill="#fff" strokeWidth={1.2} />
        <Path d="M21 8c-10-2-9 10 3 10M43 8c10-2 9 10-3 10" fill="none" strokeWidth={6} />
        <Path d="M21 8c-10-2-9 10 3 10M43 8c10-2 9 10-3 10" fill="none" stroke={gold} strokeWidth={2.5} />
        <Path d="M19.5 4h25c0 10-3 16-9 18v2h4v4h-15v-4h4v-2c-6-2-9-8-9-18Z" fill={gold} strokeWidth={2.5} />
        <Path d="M24.5 8c.3 4 1.2 6.5 3 8.5" fill="none" stroke="#fff" strokeWidth={2.2} />
        <Circle cx="22" cy="27" r="3.3" fill="#a9673f" strokeWidth={2} />
        <Circle cx="42" cy="27" r="3.3" fill="#a9673f" strokeWidth={2} />
      </G>
    </Svg>
  );
}

/** Ikona + tekst u jednom redu. */
export function IconText({ name, color, size = 16, children, bold }: { name: IconName; color?: string; size?: number; children: ReactNode; bold?: boolean }) {
  const { p } = useTheme();
  const c = color ?? p.text;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
      <Icon name={name} size={size} color={c} />
      <Text style={{ color: c, fontSize: 15, fontWeight: bold ? '700' : '400', flexShrink: 1 }}>{children}</Text>
    </View>
  );
}
