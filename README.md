# 代码回音 · my-blog-system

个人博客系统：记录学习，听见回音。零依赖静态站 + Vercel serverless 管理接口，
文章以 Markdown 存 GitHub 仓库，页面密码编辑、保存自动部署。PC + 移动端响应式。

## 结构

```
index.html / styles.css / app.js   前台 SPA（hash 路由）+ 管理面板 + 全屏编辑器
build_data.py                      构建：扫描 content 生成 dist/（零依赖）
api/admin.js                       管理接口（save_post/delete_post/save_categories/upload_image/get_post）
api/redeploy.js                    重新部署接口
api/_shared.js                     密码校验 / GitHub Contents API 共享逻辑
content/categories.json            分类（slug/name/desc/order）
content/posts/<分类>/<slug>.md     文章（frontmatter: title/category/tags/date/status/order）
content/assets/                    上传图片（构建时复制到 dist/assets/）
tests/test_api.js                  API mock 测试：node tests/test_api.js
scripts/migrate.py                 一次性迁移脚本（旧 notes-sites -> 本博客，已执行）
```

路由：`#/` 首页、`#/category/<slug>` 分类、`#/tags` 标签总览、`#/tag/<tag>` 标签页、
`#/post/<分类>/<slug>` 文章、`#/admin` 管理（输编辑密码）。

## 本地运行

```bash
python3 build_data.py
python3 -m http.server 8000 -d dist   # 打开 http://localhost:8000
node tests/test_api.js
```

本地静态预览没有 /api，编辑/管理保存需部署到 Vercel 后使用。

## 部署（Vercel）

1. GitHub 建公开仓库 `my-blog-system` 并推送本目录。
2. Vercel 新建项目导入该仓库（Root Directory 为仓库根，构建配置已在 vercel.json）。
3. 项目 Settings -> Git -> Deploy Hooks 建一个 hook（分支 main）。
4. GitHub 建 fine-grained token：仅本仓库、Contents 读写。
5. Vercel 环境变量（Production）：`EDIT_PASSWORD`（自设编辑密码）、`GITHUB_TOKEN`、
   `GITHUB_REPO=owner/my-blog-system`、`GITHUB_BRANCH=main`、`DEPLOY_HOOK_URL`（第 3 步的 hook）。
6. 重新部署一次使环境变量生效。

## 日常使用

- 写文章：`#/admin` 输密码 -> 新建文章 -> 全屏编辑器（标题/分类/slug/标签/日期/状态/排序 + Markdown 预览）-> 保存并部署，约一分钟上线。草稿不出现在前台。
- 分类：管理面板里新建/改名/排序/删除（分类下有文章时禁止删除），保存后自动部署。
- 图片：编辑器内点「上传图片」或粘贴/拖拽，前端压缩限宽 1600px 后存入仓库 `content/assets/` 并插入正文，随保存一起部署。单张上限 3MB。图片多了可迁对象存储（如 Cloudflare R2 免费档），正文换链接即可。
- 也可以直接在 GitHub 网页改 `content/` 下文件，同样自动部署。

## 数据与扩展

正文是纯文本 Markdown + frontmatter，天然带 Git 版本历史与备份，迁移无锁定。
文章到几千篇时搜索索引可改分片；评论/阅读量等动态功能再接免费档数据库，正文仍留 Git。

<!-- favicon 已添加 -->
