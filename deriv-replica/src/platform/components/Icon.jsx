import React from 'react';

const P = {
  cursor: <path d="M5 3l6.5 17 2.6-6.9L21 10.5 5 3z" />,
  trend: <><circle cx="5" cy="18" r="1.6" /><circle cx="19" cy="6" r="1.6" /><path d="M6.5 16.5L17.5 7.5" /></>,
  ray: <><circle cx="5" cy="18" r="1.6" /><path d="M6.5 16.5L19 6" /><path d="M19 6l-4.2.6M19 6l-.6 4.2" /></>,
  hline: <><path d="M3 12h18" /><circle cx="7" cy="12" r="1.5" /><circle cx="17" cy="12" r="1.5" /></>,
  hray: <><path d="M3 12h14" /><path d="M17 12l-4-2.5M17 12l-4 2.5" /></>,
  vline: <><path d="M12 3v18" /><circle cx="12" cy="7" r="1.5" /><circle cx="12" cy="17" r="1.5" /></>,
  channel: <><path d="M4 17L18 5" /><path d="M6 21L20 9" /></>,
  fib: <><path d="M3 7h18M3 11h18M3 15h18M3 19h18" /><path d="M6 4v16" /></>,
  rect: <rect x="4" y="5" width="16" height="14" rx="1.5" />,
  circle: <circle cx="12" cy="12" r="8" />,
  triangle: <path d="M12 4l9 16H3L12 4z" />,
  arrow: <><path d="M4 20L19 5" /><path d="M19 5l-5 .8M19 5l-.8 5" /></>,
  text: <><path d="M5 5h14M12 5v14M8 19h8" /></>,
  measure: <><path d="M4 16L16 4l4 4L8 20l-4-4z" /><path d="M8 12l2 2M11 9l2 2M14 6l2 2" /></>,
  long: <><rect x="4" y="10" width="16" height="9" rx="1" /><path d="M12 3v6M12 3l-3 3M12 3l3 3" /></>,
  short: <><rect x="4" y="5" width="16" height="9" rx="1" /><path d="M12 21v-6M12 21l-3-3M12 21l3-3" /></>,
  brush: <path d="M4 20c3 0 4-2 4-4 0-1.5-1-2.5-2.5-2.5C4 13.5 3 15 3 17c0 1.5-1 2-2 2 1 1 2 1 3 1zM9 15l9-9 2 2-9 9" />,
  note: <><path d="M4 5h16v11H9l-5 4V5z" /><path d="M8 9h8M8 12h5" /></>,
  tag: <><path d="M4 4h7l9 9-7 7-9-9V4z" /><circle cx="8" cy="8" r="1.4" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></>,
  star: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3z" />,
  chevron: <path d="M7 9l5 5 5-5" />,
  right: <path d="M9 6l6 6-6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  trash: <><path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13" /><path d="M10 11v6M14 11v6" /></>,
  undo: <><path d="M9 7L4 12l5 5" /><path d="M5 12h8a6 6 0 016 6" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" /></>,
  camera: <><rect x="3" y="6" width="18" height="14" rx="2" /><circle cx="12" cy="13" r="4" /><path d="M8 6l1.5-2h5L16 6" /></>,
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  moon: <path d="M20 15.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 15.5z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19" /></>,
  layers: <><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 12l9 5 9-5M3 16l9 5 9-5" /></>,
  chart: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
  bell: <><path d="M6 16V11a6 6 0 1112 0v5l2 3H4l2-3z" /><path d="M10 21h4" /></>,
  sparkles: <><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15zM5 15l.6 1.4L7 17l-1.4.6L5 19l-.6-1.4L3 17l1.4-.6L5 15z" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  refresh: <><path d="M20 11a8 8 0 10-2.3 6.7" /><path d="M20 4v7h-7" /></>,
  download: <><path d="M12 3v12M12 15l-4-4M12 15l4-4" /><path d="M4 19h16" /></>,
  grid: <><rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="3" width="8" height="8" rx="1" /><rect x="3" y="13" width="8" height="8" rx="1" /><rect x="13" y="13" width="8" height="8" rx="1" /></>,
  single: <rect x="3" y="4" width="18" height="16" rx="2" />,
  play: <path d="M7 4l13 8-13 8V4z" />,
  pause: <path d="M7 4h4v16H7zM15 4h4v16h-4z" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></>,
  warning: <><path d="M12 3l10 18H2L12 3z" /><path d="M12 9v5M12 17.5v.5" /></>,
  check: <path d="M4 12l5 5L20 6" />,
  external: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M19 14v5H5V5h5" /></>,
  lock: <><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 018 0v3" /></>,
  eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  code: <path d="M8 6l-5 6 5 6M16 6l5 6-5 6" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  wifi: <><path d="M4 9a12 12 0 0116 0M7 12a8 8 0 0110 0M10 15a4 4 0 014 0" /><circle cx="12" cy="19" r="1" /></>,
  dot: <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />,
  up: <path d="M12 5l6 8H6l6-8z" fill="currentColor" stroke="none" />,
  down: <path d="M12 19l-6-8h12l-6 8z" fill="currentColor" stroke="none" />,
  sliders: <><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" fill="var(--panel)" /><circle cx="15" cy="12" r="2" fill="var(--panel)" /><circle cx="7" cy="18" r="2" fill="var(--panel)" /></>,
  palette: <><path d="M12 3a9 9 0 100 18c1.5 0 2-1 2-2 0-1.2-1-1.5-1-2.5 0-1 .8-1.5 2-1.5h2a4 4 0 004-4c0-4.4-4-8-9-8z" /><circle cx="7.5" cy="10" r="1" /><circle cx="10" cy="6.8" r="1" /><circle cx="15" cy="7.5" r="1" /></>,
  magnet: <path d="M5 4v8a7 7 0 0014 0V4h-4v8a3 3 0 01-6 0V4H5z" />,
  target: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>,
  database: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" /></>,
  zap: <path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" />,
  clockSmall: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 1.5" /></>,
  filter: <path d="M3 5h18l-7 8v6l-4 2v-8L3 5z" />,
  arrowUpRight: <path d="M6 18L18 6M9 6h9v9" />,
  arrowDownRight: <path d="M6 6l12 12M18 9v9H9" />,
  pin: <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6zM12 14v7" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" /></>,
  fullscreen: <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" />,
};

export default function Icon({ name, size = 18, className = '', strokeWidth = 1.7, ...rest }) {
  const path = P[name] || P.dot;
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {path}
    </svg>
  );
}
