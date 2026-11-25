const paths = {
  plan: '<path d="m3 7 6-3 6 3 6-3v13l-6 3-6-3-6 3zM9 4v13m6-10v13"/>',
  ruler: '<path d="m3 15 12-12 6 6L9 21zM7 11l3 3m1-7 3 3m1-7 3 3"/>',
  register: '<rect x="5" y="4" width="14" height="17" rx="1"/><path d="M9 8h6M9 12h6m-6 4h4"/>',
  report: '<path d="M5 3h9l5 5v13H5zM14 3v5h5M8 17v-3m4 3v-6m4 6v-4"/>',
  layers: '<path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  fit: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0z"/><circle cx="12" cy="10" r="2"/>',
  warning: '<path d="m12 3 10 17H2zM12 9v5m0 2v1"/>',
  cloud: '<path d="M7 18a5 5 0 1 1 0-10 6 6 0 0 1 11-1 5.5 5.5 0 0 1 0 11M12 20V10m-4 4 4-4 4 4"/>',
  check: '<path d="m4 12 5 5L20 6"/>', wifi: '<path d="M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0m-11 4a6 6 0 0 1 8 0"/><circle cx="12" cy="20" r=".7"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18"/>', chevron: '<path d="m9 5 7 7-7 7"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7v6l4 2"/>',
  slider: '<path d="M3 7h6m6 0h6M3 17h10m6 0h2"/><circle cx="12" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
  photo: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3"/>',
  package: '<path d="M3 8h18v12H3zM5 4h14v4H5zM9 12h6"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>', arrowUp: '<path d="M6 18 18 6M6 6h12v12"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  cursor: '<path d="m5 3 13 10-7 1-3 7z"/>', mode: '<rect x="5" y="5" width="14" height="14"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/><rect x="9" y="9" width="6" height="6"/>',
  mechanical: '<path d="M3 20h18M4 20V9l5 3V8l5 4V5h4l2 15M7 16h1m3 0h1m3 0h1"/>',
  solar: '<path d="M5 10h14l2 8H3zm7 0v8m-8-4h16M9 21h6m-3-3v3M7 6V3m-3 4L2 5m8 2 2-2"/>',
  parking: '<path d="M3 21V7l9-4 9 4v14M2 21h20M6 10h12M6 14h12M6 18h12"/>'
} as const;
export type IconName = keyof typeof paths;
export function icon(name: IconName): string {
  return '<svg class="fp-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
}
export const brand = '<svg class="fp-brand" aria-hidden="true" viewBox="0 0 38 38"><rect width="38" height="38" fill="#f16c46"/><path d="M7 28 17 8h15l-2.7 5.2H20l-2.2 4.4h8.8l-2.5 5h-8.8L12.7 28z" fill="#181c1d"/></svg>';
