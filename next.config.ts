import type { NextConfig } from "next";
import { cabecalhosDeSeguranca } from "./src/lib/cabecalhos-seguranca";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // O e2e faz o build de produção em outra pasta (NEXT_DIST_DIR=.next-e2e), sem sobrescrever o .next do dev.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Pacotes que o Next não deve empacotar: usam recursos do Node e rodam do node_modules (o standalone os inclui).
  serverExternalPackages: ["pg-boss", "@tus/server", "@tus/file-store"],
  // O service worker nunca fica em cache (cada deploy entrega o novo) e é servido como JavaScript.
  async headers() {
    return [
      // Fora de /api/: o DANFE em PDF abre no visualizador e as mídias mantêm os cabeçalhos próprios (Fase 2).
      { source: "/((?!api/).*)", headers: cabecalhosDeSeguranca({ desenvolvimento: process.env.NODE_ENV === "development" }) },
      // (extra) A entrada pelo Bitbrain leva o passe na URL: sem Referer em nenhum caso. Vem depois da regra acima porque, no
      // mesmo cabeçalho, a última regra vence (e o cabeçalho da própria rota perde para a regra do config; visto no next dev).
      { source: "/entrar", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
  experimental: {
    serverActions: {
      // Planilhas de até 5 MB (spec §6.8) mais a folga do multipart. O nginx da VPS precisa aceitar o mesmo (6m).
      bodySizeLimit: "6mb",
    },
  },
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
