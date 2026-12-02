// Worker da Cloudflare: repassa tudo para o OpenNext e roda os crons que na Vercel ficavam no vercel.json.
// Os crons chamam as mesmas rotas, com "Authorization: Bearer CRON_SECRET", como o Vercel Cron fazia.
// @ts-ignore gerado pelo build (npm run cf:build)
import handler from "./.open-next/worker.js";

const CRON_ROUTES = {
  "0 10 * * *": "/api/cron/automacoes",
  "0 9 * * *": "/api/cron/voos",
};

export default {
  fetch: handler.fetch,

  async scheduled(controller, env, ctx) {
    const path = CRON_ROUTES[controller.cron];
    if (!path) return;
    const base = env.APP_URL || "https://painelgestaofredy.leadsteteatete.workers.dev";
    const req = new Request(new URL(path, base), { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
    const res = await handler.fetch(req, env, ctx);
    console.log(`cron ${controller.cron} ${path} -> ${res.status}`, (await res.text()).slice(0, 500));
  },
};

// @ts-ignore
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
