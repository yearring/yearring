// 年轮状态页的 Host 路由（2026-12-23 并入主插件）
// 只读：每次请求重新读；不改记忆、不缓存。webServer 通过 ctx.inject 可选拿：
// 没有网页服务的环境（CLI 等）不会注册路由，年轮其余功能照常。
import { readStatus } from '../status.js';

export const STATUS_PATH = '/yearring-status';

export function registerStatusView(ctx, getPaths) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: STATUS_PATH,
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          const body = JSON.stringify({ ok: false, error: 'method not allowed' });
          res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', allow: 'GET, HEAD', 'content-length': Buffer.byteLength(body) });
          res.end(body);
          return;
        }
        let payload, statusCode = 200;
        try { payload = await readStatus({ paths: getPaths() }); }
        catch (error) { statusCode = 500; payload = { ok: false, error: String((error && error.message) || error) }; }
        const body = JSON.stringify(payload);
        res.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store, max-age=0', 'x-content-type-options': 'nosniff', 'content-length': Buffer.byteLength(body) });
        res.end(req.method === 'HEAD' ? undefined : body);
      },
    }));
  });
}
