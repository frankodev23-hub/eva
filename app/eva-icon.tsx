const paths = {
  spark: "M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z",
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z",
  moon: "M20 15A8.5 8.5 0 0 1 9 4a8.8 8.8 0 1 0 11 11z",
  search: "M21 21l-4.4-4.4M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z",
  refresh: "M20 7v5h-5M20 12a8 8 0 1 0-2 5.3",
  calendar: "M8 3v4m8-4v4M4 9h16M4 5h16v16H4z",
  plus: "M12 5v14M5 12h14",
  done: "m5 12 4 4L19 6",
  close: "m6 6 12 12M18 6 6 18",
  invoice: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6m-6 4h6",
  people: "M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m18 0v-2a4 4 0 0 0-3-4M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm3-4a4 4 0 0 1 0 8",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  mapPin: "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0ZM12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  route: "M8 5h8a4 4 0 0 1 0 8H8a3 3 0 0 0 0 6h8M4 5a2 2 0 1 0 4 0 2 2 0 0 0-4 0Zm12 14a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z",
  bell: "M6 9a6 6 0 1 1 12 0v5l2 3H4l2-3zm4 11h4",
  message: "M4 5h16v12H9l-5 4zM8 9h8m-8 4h5",
  view: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  download: "M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5",
  save: "M5 3h12l4 4v14H3V3h2zm2 0v6h10V3M7 21v-8h10v8",
  folder: "M3 6h7l2 2h9v12H3z",
  trash: "M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3",
  logout: "M10 4H4v16h6m4-12 4 4-4 4m-5-4h9",
  left: "m15 6-6 6 6 6",
  right: "m9 6 6 6-6 6",
} satisfies Record<string, string>;

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg className="eva-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
