export default {
  async fetch(request, env) {
    if (!env.BACKEND) return new Response('站点尚未完成配置，请稍后再试。', { status: 503 });
    return env.BACKEND.fetch(request);
  }
};
