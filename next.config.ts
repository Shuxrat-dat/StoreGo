import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Запасная обработка фото (D108): пакеты грузятся из node_modules как есть, не вшиваются в сборку (.wasm читается с диска).
  serverExternalPackages: ["@jsquash/webp", "wasm-feature-detect", "jpeg-js", "pngjs"],
  // Только dev: разрешает открывать сайт по адресу компьютера в локальной сети (иначе скрипты страницы не загружаются и вход не работает).
  allowedDevOrigins: ["192.168.1.8"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
