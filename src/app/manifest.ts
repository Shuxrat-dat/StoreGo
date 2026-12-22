import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "StoreGo — Учёт и касса",
    short_name: "StoreGo",
    description: "Система учёта и кассы для розничных магазинов",
    start_url: "/app",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#09090b",
    orientation: "any",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
