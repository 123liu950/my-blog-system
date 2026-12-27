'use strict';
/* 代码回音 API 共享逻辑。零依赖：Node 原生 crypto / fetch。
   密码与 token 只从环境变量读，不进仓库、不回显。 */
const crypto = require('crypto');

const MAX_BODY_BYTES = 6 * 1024 * 1024; // 含图片 base64（单图另限 3MB）
const SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,79}$/;

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body) > MAX_BODY_BYTES) throw httpError(413, '请求体过大');
    try { return JSON.parse(req.body || '{}'); } catch (e) { throw httpError(400, '请求格式错误'); }
  }
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw httpError(413, '请求体过大');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch (e) { throw httpError(400, '请求格式错误'); }
}

function httpError(status, message) {
  const err = new Error(message); err.status = status; return err;
}

/* 常量时间比较：先哈希再 timingSafeEqual。 */
function passwordOk(given) {
  const expected = process.env.EDIT_PASSWORD || '';
  if (!expected || typeof given !== 'string' || !given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function requirePost(req, res) {
  if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: '只支持 POST' }); return false; }
  return true;
}

function validSlug(s) { return typeof s === 'string' && SLUG_RE.test(s); }

/* ---- GitHub Contents API ---- */
function ghConfig() {
  const repo = process.env.GITHUB_REPO || '';
  const token = process.env.GITHUB_TOKEN || '';
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) throw httpError(500, '服务器未配置仓库写入');
  return { repo, token, branch };
}
async function gh(path, options, query) {
  const { repo, token } = ghConfig();
  const res = await fetch('https://api.github.com/repos/' + repo + '/contents/' +
    path.split('/').map(encodeURIComponent).join('/') + (query || ''), {
    ...options,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'my-blog-system',
      ...(options && options.headers),
    },
  });
  return res;
}
/* 返回 {sha, text} 或 null（不存在） */
async function ghGet(path) {
  const { branch } = ghConfig();
  const res = await gh(path, { method: 'GET' }, '?ref=' + encodeURIComponent(branch));
  if (res.status === 404) return null;
  if (!res.ok) throw httpError(502, '读取仓库失败（' + res.status + '）');
  const data = await res.json();
  return { sha: data.sha, text: Buffer.from(data.content || '', 'base64').toString('utf8') };
}
async function ghPut(path, buffer, message, sha) {
  const { branch } = ghConfig();
  const body = { message, content: buffer.toString('base64'), branch };
  if (sha) body.sha = sha;
  const res = await gh(path, { method: 'PUT', body: JSON.stringify(body) });
  if (!res.ok) throw httpError(502, '写入仓库失败（' + res.status + '）');
  return res.json();
}
async function ghDelete(path, message, sha) {
  const { branch } = ghConfig();
  const res = await gh(path, { method: 'DELETE', body: JSON.stringify({ message, sha, branch }) });
  if (!res.ok) throw httpError(502, '删除仓库文件失败（' + res.status + '）');
  return res.json();
}

module.exports = { sendJson, readJsonBody, httpError, passwordOk, requirePost,
                   validSlug, ghGet, ghPut, ghDelete, MAX_BODY_BYTES };
