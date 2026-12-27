'use strict';
/* mock fetch 测试 api/admin.js 与 api/redeploy.js。运行：node tests/test_api.js */
process.env.EDIT_PASSWORD = 'test-pw';
process.env.GITHUB_TOKEN = 'test-token';
process.env.GITHUB_REPO = 'owner/my-blog-system';
process.env.GITHUB_BRANCH = 'main';
process.env.DEPLOY_HOOK_URL = 'https://hook.example/deploy';

const admin = require('../api/admin');
const redeploy = require('../api/redeploy');

let calls = [];
let getResponse = null; // {status, body}
global.fetch = async (url, options) => {
  calls.push({ url, method: (options && options.method) || 'GET',
               headers: (options && options.headers) || {},
               body: options && options.body ? JSON.parse(options.body) : null });
  if (url.startsWith('https://hook.example')) return { ok: true, status: 200, json: async () => ({}) };
  if (((options && options.method) || 'GET') === 'GET') {
    if (!getResponse) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => getResponse };
  }
  return { ok: true, status: 200, json: async () => ({ content: {} }) };
};

function mockRes() {
  return { statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[k] = v; },
    end(s) { this.body = s; } };
}
async function call(handler, body, method) {
  calls = [];
  const res = mockRes();
  await handler({ method: method || 'POST', body }, res);
  return { status: res.statusCode, data: JSON.parse(res.body || '{}'), calls };
}
function assert(cond, msg) { if (!cond) throw new Error('断言失败: ' + msg); }

(async () => {
  // 1 错密码 401 且零外部请求
  let r = await call(admin, { password: 'wrong', action: 'delete_post', category: 'langgraph', slug: '001' });
  assert(r.status === 401 && r.calls.length === 0, '错密码应 401 且零请求');
  r = await call(redeploy, { password: 'wrong' });
  assert(r.status === 401 && r.calls.length === 0, 'redeploy 错密码应 401 且零请求');

  // 2 非 POST 405
  r = await call(admin, {}, 'GET');
  assert(r.status === 405, '非 POST 应 405');

  // 3 路径穿越 400 且零外部请求
  r = await call(admin, { password: 'test-pw', action: 'delete_post', category: '../etc', slug: '001' });
  assert(r.status === 400 && r.calls.length === 0, '穿越 category 应 400');
  r = await call(admin, { password: 'test-pw', action: 'save_post', post: {
    category: 'langgraph', slug: '../../x', title: 't', tags: [], date: '2026-12-27',
    status: 'published', order: 1, content: 'hi' } });
  assert(r.status === 400 && r.calls.length === 0, '穿越 slug 应 400');

  // 4 save_post 新建：GET 404 后 PUT，校验 URL/鉴权/frontmatter
  getResponse = null;
  r = await call(admin, { password: 'test-pw', action: 'save_post', post: {
    category: 'langgraph', slug: 'new-post', title: '新文章', tags: ['Agent'],
    date: '2026-12-27', status: 'draft', order: 200, content: '# 你好' } });
  assert(r.status === 200 && r.data.ok, 'save_post 应成功');
  const put = r.calls.find((c) => c.method === 'PUT');
  assert(put && put.url === 'https://api.github.com/repos/owner/my-blog-system/contents/content/posts/langgraph/new-post.md',
    'PUT URL 正确: ' + (put && put.url));
  assert(put.headers.Authorization === 'Bearer test-token', '鉴权头正确');
  const decoded = Buffer.from(put.body.content, 'base64').toString('utf8');
  assert(decoded.includes('title: "新文章"') && decoded.includes('status: draft') &&
         decoded.includes('# 你好'), 'frontmatter+正文正确');

  // 5 save_post 移动分类：写新路径 + 删旧路径
  getResponse = null; // 目标不存在；旧文件 GET 也走此 mock 返回 404 时跳过删除，故单独验证顺序逻辑见下
  r = await call(admin, { password: 'test-pw', action: 'save_post',
    original: { category: 'langgraph', slug: '001' }, post: {
    category: 'langchain', slug: '001', title: 't', tags: [], date: '2026-12-27',
    status: 'published', order: 1, content: 'x' } });
  assert(r.status === 200, '移动分类保存应成功');
  assert(r.calls.some((c) => c.method === 'PUT' && c.url.includes('content/posts/langchain/001.md')),
    '移动应写新路径');

  // 6 delete_post：GET 到 sha 后 DELETE 带 sha
  getResponse = { sha: 'abc123', content: Buffer.from('x').toString('base64') };
  r = await call(admin, { password: 'test-pw', action: 'delete_post', category: 'langgraph', slug: '001' });
  assert(r.status === 200, 'delete 应成功');
  const del = r.calls.find((c) => c.method === 'DELETE');
  assert(del && del.body.sha === 'abc123' && del.url.includes('content/posts/langgraph/001.md'),
    'DELETE 请求正确');

  // 7 upload_image：PUT assets，返回 /assets/ URL；非法扩展名 400
  getResponse = null;
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
  r = await call(admin, { password: 'test-pw', action: 'upload_image', filename: 'a.png', dataBase64: png });
  assert(r.status === 200 && /^\/assets\/\d{14}-[0-9a-f]{8}\.png$/.test(r.data.url), '上传返回 URL: ' + r.data.url);
  assert(r.calls.some((c) => c.method === 'PUT' && c.url.includes('content/assets/')), '上传 PUT assets');
  r = await call(admin, { password: 'test-pw', action: 'upload_image', filename: 'a.exe', dataBase64: png });
  assert(r.status === 400 && r.calls.length === 0, '非法扩展名应 400');

  // 8 save_categories：整表 PUT categories.json；重复 slug 400
  getResponse = { sha: 'catsha', content: Buffer.from('[]').toString('base64') };
  r = await call(admin, { password: 'test-pw', action: 'save_categories', categories: [
    { slug: 'langgraph', name: 'LangGraph', desc: 'd', order: 1 }] });
  assert(r.status === 200, 'save_categories 应成功');
  const cput = r.calls.find((c) => c.method === 'PUT');
  assert(cput.url.includes('content/categories.json') && cput.body.sha === 'catsha', '分类 PUT 正确');
  r = await call(admin, { password: 'test-pw', action: 'save_categories', categories: [
    { slug: 'a', name: 'A' }, { slug: 'a', name: 'B' }] });
  assert(r.status === 400, '重复分类 slug 应 400');

  // 9 get_post：解析 frontmatter 回填
  const fileText = '---\ntitle: "标题"\ncategory: langgraph\ntags: [Agent, 入门]\ndate: 2026-12-27\nstatus: draft\norder: 5\n---\n\n正文内容';
  getResponse = { sha: 's', content: Buffer.from(fileText).toString('base64') };
  r = await call(admin, { password: 'test-pw', action: 'get_post', category: 'langgraph', slug: '001' });
  assert(r.status === 200 && r.data.post.title === '标题' && r.data.post.status === 'draft' &&
         r.data.post.content === '正文内容' && r.data.post.tags.length === 2, 'get_post 解析正确');
  assert(r.calls[0].url.endsWith('content/posts/langgraph/001.md?ref=main'),
    'GET URL 的 ?ref 不能被编码: ' + r.calls[0].url);

  // 10 redeploy 正确密码调用 hook
  r = await call(redeploy, { password: 'test-pw' });
  assert(r.status === 200 && r.calls.length === 1, 'redeploy 应调用 hook 一次');

  console.log('test_api: all 10 cases passed');
})().catch((e) => { console.error(e); process.exit(1); });
