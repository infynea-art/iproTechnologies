const bulb = "M9 18v-2c0-1-1-2-1.7-2.7a6 6 0 1 1 9.4 0C16 14 15 15 15 16v2Zm2 3h2";

const paths = {
  bulb,
  dashboard: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  box: "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10M7 5l10 5",
  paymentIn: "M3 13 12 19l9-6M3 18l9 4 9-4M12 2v11m-4-4 4 4 4-4",
  paymentOut: "M3 13 12 19l9-6M3 18l9 4 9-4M12 13V2M8 6l4-4 4 4",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  transfer: "M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4",
  tools: "M15 6l3 3 4-4a6 6 0 0 1-7 8L6 22a2.8 2.8 0 0 1-4-4l9-9a6 6 0 0 1 8-7z",
  cart: "M2 3h3l3 13h11l3-9H6M9 21h.01M18 21h.01",
  users: "M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m19 0v-2a4 4 0 0 0-3-4M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Zm4-3a3.5 3.5 0 0 1 0 7",
  memory: "M2 6h20v11H2zM6 10v3m4-3v3m4-3v3m4-3v3M5 17v2m5-2v2m5-2v2m5-2v2",
  bag: "M6 7h12l2 14H4zM9 8V5a3 3 0 0 1 6 0v3",
  wallet: "M21 8H4V5h15v3m2 0v12H4V8m17 4h-6v4h6m-3-2h.01",
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2c5 5 5 15 0 20-5-5-5-15 0-20Z",
  chart: "M3 21h18M5 18v-4m5 4V9m5 9v-6m5 6V5",
  settings: "m9 3-1 3-3 1-2 4 2 2v4l4 3 3-1 3 1 4-3v-4l2-2-2-4-3-1-1-3Zm6 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  history: "M20 7a8 8 0 0 0-14-2L3 8m0-5v5h5m-4 9a8 8 0 0 0 14 2l3-3m0 5v-5h-5",
  search: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 4 6 6",
  bell: "M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4",
  profile: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM15 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM5 19c2-5 12-5 14 0",

  bulbLit: bulb + "M2 10h1m18 0h1M4 4l1 1m14 0 1-1",
  laptop: "M5 5h14v11H5zM2 19h20l-3-3M2 19l3-3",
  specs: "M9 9h6v6H9zM6 6h12v12H6zM9 3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3",
  condition: "M9 3h6m-7 2H5v16h14V5h-3M8 5h8V2H8zm0 8 3 3 5-6",
  battery: "M3 7h16v10H3zM22 10v4m-12-4-2 3h4l-2 2",
  monitor: "M3 4h18v12H3zM12 16v4m-4 0h8",
  warranty: "M12 2 4 6v6c0 5 8 10 8 10s8-5 8-10V6zM8 12l3 3 5-5",
  calendar: "M4 5h16v15H4zM4 10h16M8 3v4m8-4v4m-8 7h2m4 0h2",
  phone: "M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4c0 1-1 2-2 2C11 21 3 13 3 5c0-1 1-2 2-2Z",
  chat: "M20 11.5a8 8 0 0 1-8 8c-1.4 0-2.6-.3-3.7-.9L4 20l1.3-4.1A8 8 0 1 1 20 11.5ZM8 11.5h8",
  pin: "M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0ZM14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
} as const;

export function StoreIcon({ name }: { name: keyof typeof paths }) {
  return <svg className="store-page-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
