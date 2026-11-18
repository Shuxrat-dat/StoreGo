import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
