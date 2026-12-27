'use strict';
/* POST /api/admin {password, action, ...}
   action: save_post | delete_post | save_categories | upload_image | get_post
   校验编辑密码后通过 GitHub Contents API 提交，Vercel 自动部署。
   环境变量：EDIT_PASSWORD、GITHUB_TOKEN、GITHUB_REPO、GITHUB_BRANCH。 */
const crypto = require('crypto');
const { sendJson, readJsonBody, httpError, passwordOk, requirePost,
        validSlug, ghGet, ghPut, ghDelete } = require('./_shared');

const MAX_CONTENT_CHARS = 200000;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const IMAGE_EXTS = { jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };

function postPath(category, slug) { return 'content/posts/' + category + '/' + slug + '.md'; }
function checkCatSlug(category, slug) {
  if (!validSlug(category) || !validSlug(slug)) throw httpError(400, '分类或文章标识不合法');
}
function yamlStr(s) { return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }

function buildPostFile(p) {
  const tags = (p.tags || []).map((t) => String(t).trim()).filter(Boolean).slice(0, 20);
  const fm = ['---',
    'title: ' + yamlStr(p.title),
    'category: ' + p.category,
    'tags: [' + tags.join(', ') + ']',
    'date: ' + p.date,
    'status: ' + p.status,
    'order: ' + p.order,
    '---', '', ''].join('\n');
  return fm + String(p.content || '').replace(/\r\n?/g, '\n');
}

function parsePostFile(text) {
  const meta = {}; let body = text;
  if (text.startsWith('---')) {
    const end = text.indexOf('\n---', 3);
    if (end >= 0) {
      for (const line of text.slice(3, end).split('\n')) {
        const m = line.trim().match(/^(\w+):\s*(.*)$/);
        if (!m) continue;
        let v = m[2].trim();
        if (v.startsWith('[') && v.endsWith(']')) {
          meta[m[1]] = v.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
        } else if (v.startsWith('"')) {
          try { meta[m[1]] = JSON.parse(v); } catch (e) { meta[m[1]] = v.slice(1, -1); }
        } else if (/^-?\d+$/.test(v)) meta[m[1]] = Number(v);
        else meta[m[1]] = v;
      }
      body = text.slice(end + 4).replace(/^\n+/, '');
    }
  }
  return { meta, body };
}

async function savePost(body) {
  const p = body.post || {};
  checkCatSlug(p.category, p.slug);
  if (!p.title || typeof p.title !== 'string' || p.title.length > 200) throw httpError(400, '标题不合法');
  if (!['published', 'draft'].includes(p.status)) throw httpError(400, '状态不合法');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date || '')) throw httpError(400, '日期不合法');
  if (!Number.isInteger(p.order)) p.order = 9999;
  if (typeof p.content !== 'string' || p.content.length > MAX_CONTENT_CHARS) throw httpError(400, '正文过长或不合法');
  if (p.tags && (!Array.isArray(p.tags) || p.tags.some((t) => typeof t !== 'string' || t.length > 40 || /[,\[\]]/.test(t))))
    throw httpError(400, '标签不合法');

  const orig = body.original || null;
  if (orig) checkCatSlug(orig.category, orig.slug);
  const target = postPath(p.category, p.slug);
  const moving = orig && (orig.category !== p.category || orig.slug !== p.slug);
  const existing = await ghGet(target);
  if (moving && existing) throw httpError(409, '目标位置已有同名文章');
  if (!orig && existing) throw httpError(409, '已有同名文章，换个标识');
  await ghPut(target, Buffer.from(buildPostFile(p), 'utf8'),
    'blog: ' + (orig ? '更新' : '新建') + '文章 ' + p.category + '/' + p.slug,
    existing ? existing.sha : undefined);
  let warning = null;
  if (moving) {
    const oldPath = postPath(orig.category, orig.slug);
    const old = await ghGet(oldPath);
    if (old) {
      try { await ghDelete(oldPath, 'blog: 移动文章 ' + orig.category + '/' + orig.slug + ' -> ' + p.category + '/' + p.slug, old.sha); }
      catch (e) { warning = '新位置已写入，但旧文件删除失败，请到仓库手动删除 ' + oldPath; }
    }
  }
  return { ok: true, warning };
}

async function deletePost(body) {
  checkCatSlug(body.category, body.slug);
  const path = postPath(body.category, body.slug);
  const existing = await ghGet(path);
  if (!existing) throw httpError(404, '文章不存在');
  await ghDelete(path, 'blog: 删除文章 ' + body.category + '/' + body.slug, existing.sha);
  return { ok: true };
}

async function saveCategories(body) {
  const cats = body.categories;
  if (!Array.isArray(cats) || cats.length > 100) throw httpError(400, '分类数据不合法');
  const seen = new Set();
  const clean = cats.map((c) => {
    if (!c || !validSlug(c.slug) || seen.has(c.slug)) throw httpError(400, '分类标识不合法或重复');
    seen.add(c.slug);
    if (!c.name || typeof c.name !== 'string' || c.name.length > 60) throw httpError(400, '分类名不合法');
    return { slug: c.slug, name: c.name, desc: String(c.desc || '').slice(0, 200),
             order: Number.isInteger(c.order) ? c.order : 999 };
  });
  const path = 'content/categories.json';
  const existing = await ghGet(path);
  await ghPut(path, Buffer.from(JSON.stringify(clean, null, 2) + '\n', 'utf8'),
    'blog: 更新分类', existing ? existing.sha : undefined);
  return { ok: true };
}

async function uploadImage(body) {
  const name = String(body.filename || '');
  const ext = IMAGE_EXTS[(name.split('.').pop() || '').toLowerCase()];
  if (!ext) throw httpError(400, '只支持 jpg/png/webp/gif 图片');
  if (typeof body.dataBase64 !== 'string' || !body.dataBase64) throw httpError(400, '图片数据为空');
  const buf = Buffer.from(body.dataBase64, 'base64');
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) throw httpError(413, '图片过大（上限 3MB，上传前已自动压缩仍超限）');
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
  const file = stamp + '-' + hash + '.' + ext;
  await ghPut('content/assets/' + file, buf, 'blog: 上传图片 ' + file);
  return { ok: true, url: '/assets/' + file, file };
}

async function getPost(body) {
  checkCatSlug(body.category, body.slug);
  const existing = await ghGet(postPath(body.category, body.slug));
  if (!existing) throw httpError(404, '文章不存在');
  const { meta, body: content } = parsePostFile(existing.text);
  return { ok: true, post: {
    category: body.category, slug: body.slug,
    title: meta.title || body.slug, tags: meta.tags || [],
    date: meta.date || '', status: meta.status || 'published',
    order: Number.isInteger(meta.order) ? meta.order : 9999, content,
  } };
}

const ACTIONS = { save_post: savePost, delete_post: deletePost,
                  save_categories: saveCategories, upload_image: uploadImage, get_post: getPost };

module.exports = async (req, res) => {
  if (!requirePost(req, res)) return;
  try {
    const body = await readJsonBody(req);
    if (!passwordOk(body.password)) return sendJson(res, 401, { ok: false, error: '密码错误' });
    const fn = ACTIONS[body.action];
    if (!fn) return sendJson(res, 400, { ok: false, error: '未知操作' });
    return sendJson(res, 200, await fn(body));
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    return sendJson(res, status, { ok: false, error: status === 500 ? '服务器错误' : err.message });
  }
};
