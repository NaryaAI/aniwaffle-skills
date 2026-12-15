const paths = {
  info: 'M22 12a10 10 0 1 1-10-10 10 10 0 0 1 10 10M12 11v5M12 7.5v.3',
  swap: 'M3 7h17l-4-4M21 17H4l4 4',
  time: 'M22 12a10 10 0 1 1-10-10 10 10 0 0 1 10 10M12 6v6l4 2',
  star: 'M12 2.5l3 6.2 6.8 1-4.9 4.8 1.1 6.7-6-3.2-6 3.2 1.1-6.7-4.9-4.8 6.8-1z',
  cast: 'M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M3 21v-2q0-4 5-4h6q5 0 5 4v2M18 4q6 4 0 8m3 4q2 1 2 5',
  plus: 'M5 12h14M12 5v14',
  globe: 'M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0M2 12h20M12 2C6 8 6 16 12 22C18 16 18 8 12 2',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4l13 8-13 8z',
  down: 'M5 9l7 7 7-7',
  close: 'M6 6l12 12M18 6 6 18',
  game: 'M7 5H17Q20 5 21 10L22 16Q22 21 18 19L15 16H9L6 19Q2 21 2 16L3 10Q4 5 7 5ZM6 10.5H10M8 8.5V12.5M15 11.5h.1M18 9h.1',
  light:
    'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  dark: 'M20.8 14.5A9.2 9.2 0 0 1 9.5 3.2a9 9 0 1 0 11.3 11.3Z',
  system: 'M4 4h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM12 17v3m-4 1h8',

  sound: 'M2 10v4m4-8v12m4-15v18m4-14v10m4-12v14m4-10v6',
  folder: 'M3 19V5h6l2 3h10v11z',
  film: 'M3 4h18v16H3zM7 4v16M17 4v16M3 9h4m-4 6h4m10-6h4m-4 6h4',
  list: 'M3 6h1m4 0h13M3 12h1m4 0h13M3 18h1m4 0h13',
  upload: 'M12 16V3M7 8l5-5 5 5M4 16v5h16v-5',
  search: 'M15 15l6 6M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  layers: 'M2 7 12 2l10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  next: 'm9 5 7 7-7 7',
  prev: 'm15 5-7 7 7 7',
  reload: 'M20 12a8 8 0 1 1-3-6M20 3v5h-5',
  save: 'M4 4h13l3 3v13H4zM8 4v6h7V4M8 20v-6h8v6',
  spark: 'M9 5q1 7 7 8-6 1-7 8-1-7-7-8 6-1 7-8ZM18 2q0 4 4 4-4 0-4 4 0-4-4-4 4 0 4-4Z',
  mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1m-7 8v3m-4 0h8',
  headphones: 'M3 16v-4a9 9 0 0 1 18 0v4M4 13h3v7H5q-2 0-2-2v-3q0-2 1-2ZM20 13h-3v7h2q2 0 2-2v-3q0-2-1-2Z',
  check: 'm4 12 5 5 11-11',
  maximize: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  settings: 'M4 7h5m4 0h7M4 17h10m4 0h2M9 5h4v4H9zM14 15h4v4h-4z',
  plug: 'm6 18-3 3m9-16 7 7m-4-4 4-4m-1 7 4-4M6 11l7 7M3 15l6 6m0-3 4-4m-7 1 4-4',
}
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="17"
      height="17"
      stroke="currentColor"
      fill="none"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
