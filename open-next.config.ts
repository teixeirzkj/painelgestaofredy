import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";

export default {
  ...defineCloudflareConfig({
    incrementalCache: r2IncrementalCache,
  }),
  // webpack em vez de Turbopack: no Windows o Turbopack cria links simbólicos (@prisma/client-<hash>)
  // que o OpenNext não consegue copiar sem modo desenvolvedor. A Vercel continua usando "npm run build".
  buildCommand: "npx next build --webpack",
};
