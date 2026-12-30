'use strict';
/* 代码回音 — 个人博客 SPA（hash 路由，零依赖）。
   数据：data/index.json（分类+文章 meta）/ data/posts/<cat>/<slug>.json / data/search.json
   管理：编辑密码（sessionStorage）+ POST /api/admin，保存提交 GitHub 后自动部署。 */

const $ = (id) => document.getElementById(id);
const els = {
  main: $('mainScroll'), view: $('view'),
  sidebar: $('sidebar'), scrim: $('sidebarScrim'), tabbar: $('tabbar'),
  catTree: $('catTree'), treeFilter: $('treeFilter'), tagCloud: $('tagCloud'),
  outlineList: $('outlineList'),
  searchInput: $('searchInput'), searchResults: $('searchResults'), toast: $('toast'),
  statusCount: $('statusCount'), statusContext: $('statusContext'),
  articleTools: $('articleTools'), articleToolsToggle: $('articleToolsToggle'),
};
const editorEls = {
  modal: $('editorModal'), title: $('editorTitle'), status: $('editorStatus'),
  text: $('editorText'), preview: $('editorPreview'),
  fTitle: $('fTitle'), fCategory: $('fCategory'), fSlug: $('fSlug'),
  fTags: $('fTags'), fDate: $('fDate'), fStatus: $('fStatus'), fOrder: $('fOrder'),
  pwModal: $('passwordModal'), pw: $('passwordInput'),
};
const state = {
  index: null,            // data/index.json
  route: null,            // {name, category, slug, tag}
  currentPost: null,      // 当前文章 json
  headings: [],
  panel: 'explorer', expandedCats: {}, treeFilter: '', tabs: [],
  searchIndex: null, searchLoading: null, searchActive: -1,
  loadSeq: 0,
  postCache: new Map(), // 文章 JSON 内存缓存，tab 切换不重复请求
  editing: null,          // {original: {category, slug} | null}
  uploadedPreviews: {},   // '/assets/x.jpg' -> dataURL（部署前预览）
  adminFilter: { category: '', status: '', title: '' },
};

/* ---------------- 工具 ---------------- */
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(url + ' -> HTTP ' + res.status);
  return res.json();
}
let toastTimer = null;
function toast(msg) {
  els.toast.textContent = msg; els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2600);
}
function publishedPosts() { return state.index.posts.filter((p) => p.status === 'published'); }
function categoryOf(slug) { return state.index.categories.find((c) => c.slug === slug); }
function postHref(p) { return '#/post/' + p.category + '/' + p.slug; }
function tagChips(tags) {
  return (tags || []).map((t) =>
    '<a class="tag-chip" href="#/tag/' + encodeURIComponent(t) + '">' + escapeHtml(t) + '</a>').join('');
}
function postListHtml(posts, showCategory) {
  if (!posts.length) return '<div class="card post-list"><p class="loading" style="padding:12px">暂无文章</p></div>';
  return '<div class="card post-list">' + posts.map((p) =>
    '<a class="post-item" href="' + postHref(p) + '"><span class="p-title">' + escapeHtml(p.title) +
    '</span><span class="p-meta">' +
    (showCategory ? escapeHtml((categoryOf(p.category) || {}).name || p.category) + ' · ' : '') +
    escapeHtml(p.date || '') + '</span></a>').join('') + '</div>';
}


/* 列表标题过滤：输入框 + 容器，实时按 title 包含匹配（不区分大小写） */
function titleFilterHtml(id, placeholder) {
  return '<div class="list-filter"><input id="' + id + '" type="search" placeholder="' +
    placeholder + '" aria-label="按标题过滤"></div>';
}
function bindTitleFilter(inputId, getPosts, renderList) {
  const input = $(inputId);
  if (!input) return;
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    const all = getPosts();
    renderList(q ? all.filter((p) => p.title.toLowerCase().includes(q)) : all, q);
  });
}

/* ---------------- 分页（每页 20 条） ----------------
   mountPagedList(containerId, renderItems, onDraw)：renderItems(本页条目) 返回 HTML，
   onDraw 在每次渲染后回调（管理页用来绑行按钮）。setItems 重置到第 1 页。 */
const PAGE_SIZE = 20;
function paginationHtml(page, totalPages, total) {
  if (totalPages <= 1) return '';
  const nums = new Set([1, totalPages]);
  for (let i = page - 2; i <= page + 2; i++) if (i >= 1 && i <= totalPages) nums.add(i);
  const sorted = [...nums].sort((a, b) => a - b);
  let html = '<nav class="pagination" aria-label="分页">' +
    '<button type="button" class="page-btn" data-page="' + (page - 1) + '"' +
    (page <= 1 ? ' disabled' : '') + '>上一页</button>';
  let prev = 0;
  for (const n of sorted) {
    if (n - prev > 1) html += '<span class="page-ellipsis">…</span>';
    html += '<button type="button" class="page-btn' + (n === page ? ' active' : '') +
      '" data-page="' + n + '"' + (n === page ? ' aria-current="page"' : '') + '>' + n + '</button>';
    prev = n;
  }
  html += '<button type="button" class="page-btn" data-page="' + (page + 1) + '"' +
    (page >= totalPages ? ' disabled' : '') + '>下一页</button>' +
    '<span class="page-info">共 ' + total + ' 条 · 第 ' + page + '/' + totalPages + ' 页</span></nav>';
  return html;
}
function mountPagedList(containerId, renderItems, onDraw) {
  const box = $(containerId);
  let items = [], page = 1;
  function draw() {
    const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    if (page > totalPages) page = totalPages;
    if (page < 1) page = 1;
    const slice = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    box.innerHTML = renderItems(slice) + paginationHtml(page, totalPages, items.length);
    if (onDraw) onDraw();
  }
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-page]');
    if (!btn || btn.disabled || btn.classList.contains('active')) return;
    page = parseInt(btn.dataset.page, 10) || 1;
    draw();
  });
  return { setItems(next) { items = next; page = 1; draw(); } };
}

/* highlight:start — 零依赖语法高亮（运行时对代码块做，不改数据、不改原文）
   顺序扫描：注释/字符串先于关键字判定，字符串里的 #、注释里的引号不会误判。
   输出仅在原文外包 <span class="tok-*">，textContent 与原文逐字一致。 */

function escapeCodeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const HL_KEYWORDS = {
  python: new Set(('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case').split(' ')),
  bash: new Set(('if then else elif fi for while until do done case esac function select in time coproc').split(' ')),
  sql: new Set(('SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE DROP ALTER ADD PRIMARY KEY NOT NULL DEFAULT AS JOIN LEFT RIGHT INNER OUTER FULL ON GROUP BY ORDER HAVING LIMIT OFFSET UNION ALL DISTINCT AND OR IN IS LIKE BETWEEN EXISTS CASE WHEN THEN ELSE END INDEX VIEW CONSTRAINT REFERENCES UNIQUE CHECK RETURNING WITH RECURSIVE OVER PARTITION').split(' ')),
  powershell: new Set(('if else elseif foreach for while do switch function param return break continue try catch finally throw class enum using in begin process end filter workflow').split(' ')),
  mermaid: new Set(('graph flowchart sequenceDiagram classDiagram stateDiagram erDiagram gantt pie journey gitGraph mindmap timeline subgraph end participant actor note loop alt opt par and rect activate deactivate LR RL TB BT TD direction').split(' ')),
};
const HL_BUILTINS = {
  python: new Set(('print len range str int float bool list dict set tuple type isinstance issubclass super object open enumerate zip map filter sorted reversed min max sum abs round repr id hash iter next getattr setattr hasattr callable input format vars dir help Exception ValueError TypeError KeyError IndexError RuntimeError StopIteration NotImplementedError True False None Ellipsis NotImplemented').split(' ')),
  bash: new Set(('echo cd pwd ls mkdir rm cp mv cat grep sed awk curl wget tar chmod chown export source alias set unset shift exit return local declare readonly test printf read sleep touch head tail find xargs sort uniq wc env which python python3 pip pip3 node npm npx git docker kubectl ssh scp rsync systemctl service journalctl ps kill top df du free uname hostname whoami sudo apt apt-get yum brew make gcc java go cargo').split(' ')),
  sql: new Set(('INT INTEGER BIGINT SMALLINT VARCHAR CHAR TEXT BOOLEAN BOOL DATE TIMESTAMP DATETIME FLOAT DOUBLE DECIMAL NUMERIC SERIAL BIGSERIAL UUID JSON JSONB BLOB').split(' ')),
};
const HL_LANG_ALIAS = { py: 'python', python3: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', ps1: 'powershell', ps: 'powershell', pwsh: 'powershell', dotenv: 'env' };

function highlightCode(source, langRaw) {
  const lang = HL_LANG_ALIAS[String(langRaw || '').toLowerCase()] || String(langRaw || '').toLowerCase();
  const known = ['python', 'bash', 'sql', 'powershell', 'mermaid', 'env', 'gitignore'];
  if (!source || !known.includes(lang)) return escapeCodeHtml(source);

  let out = '';
  let i = 0;
  let prev = ''; // 上一个有意义 token 的文本（小写），用于 def/class 后命名判定
  const n = source.length;

  function emit(type, text) {
    out += type ? '<span class="tok-' + type + '">' + escapeCodeHtml(text) + '</span>'
                : escapeCodeHtml(text);
    if (text.trim()) prev = text.toLowerCase();
  }
  function matchAt(re) {
    const m = re.exec(source.slice(i));
    return m ? m[0] : null;
  }
  // 从 i 处的引号开始扫描字符串，返回结束下标（不含）；处理转义与三引号
  function scanQuoted(quote, allowEscape, doubleEscape) {
    let j = i + quote.length;
    while (j < n) {
      if (allowEscape && source[j] === '\\') { j += 2; continue; }
      if (source.startsWith(quote, j)) {
        if (doubleEscape && source[j + quote.length] === quote) { j += quote.length * 2; continue; }
        return j + quote.length;
      }
      if (quote.length === 1 && source[j] === '\n') return j; // 未闭合，到行尾为止
      j++;
    }
    return n;
  }

  while (i < n) {
    const ch = source[i];
    let m;

    // 空白
    if ((m = matchAt(/^[ \t\r\n]+/))) { emit(null, m); i += m.length; continue; }

    // 注释（先于字符串/关键字）
    if (lang === 'powershell' && source.startsWith('<#', i)) {
      const end = source.indexOf('#>', i + 2);
      const text = source.slice(i, end < 0 ? n : end + 2);
      emit('com', text); i += text.length; continue;
    }
    if (lang === 'sql' && source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      const text = source.slice(i, end < 0 ? n : end + 2);
      emit('com', text); i += text.length; continue;
    }
    if (lang === 'sql' && source.startsWith('--', i) && /[\s]/.test(source[i + 2] || ' ')) {
      m = matchAt(/^--[^\n]*/); emit('com', m); i += m.length; continue;
    }
    if (lang === 'mermaid' && source.startsWith('%%', i)) {
      m = matchAt(/^%%[^\n]*/); emit('com', m); i += m.length; continue;
    }
    if (ch === '#' && ['python', 'powershell', 'env', 'gitignore'].includes(lang)) {
      m = matchAt(/^#[^\n]*/); emit('com', m); i += m.length; continue;
    }
    if (ch === '#' && lang === 'bash' && (i === 0 || /[\s;|&()]/.test(source[i - 1]))) {
      m = matchAt(/^#[^\n]*/); emit('com', m); i += m.length; continue;
    }

    // 字符串（Python 带 r/b/f/u 前缀与三引号）
    if (lang === 'python' && (m = matchAt(/^([rRbBfFuU]{0,3})('''|"""|'|")/))) {
      const prefix = m.slice(0, m.length - (m.endsWith("'''") || m.endsWith('"""') ? 3 : 1));
      const quote = m.slice(prefix.length);
      i += prefix.length;
      const end = scanQuoted(quote, !/[rR]/.test(prefix), false);
      emit('str', prefix + source.slice(i, end)); i = end; continue;
    }
    if (ch === "'" || ch === '"' || (lang === 'sql' && ch === '`')) {
      const isSingle = ch === "'";
      const end = scanQuoted(ch,
        lang === 'bash' || lang === 'powershell' ? !isSingle : lang !== 'sql',
        (lang === 'sql' || lang === 'powershell') && isSingle);
      emit('str', source.slice(i, end)); i = end; continue;
    }

    // Python 装饰器 @name.attr
    if (lang === 'python' && ch === '@' && (m = matchAt(/^@[\w]+(?:\.[\w]+)*/))) {
      emit('deco', m); i += m.length; continue;
    }

    // 变量 $VAR / ${VAR} / $1（bash、powershell、env）
    if (ch === '$' && ['bash', 'powershell', 'env'].includes(lang) &&
        (m = matchAt(/^\$\{[^}]*\}/) || matchAt(/^\$[\w:]+/) || matchAt(/^\$[@#?*!$-]/))) {
      emit('var', m); i += m.length; continue;
    }

    // PowerShell 参数 -Name（仅跟在命令/标识符之后，避免误伤减法）
    if (lang === 'powershell' && ch === '-' && /[a-z]/.test(prev) &&
        (m = matchAt(/^-[A-Za-z][\w-]*/))) {
      emit('prop', m); i += m.length; continue;
    }

    // 数字
    if (/[0-9]/.test(ch) &&
        (m = matchAt(/^0[xX][0-9a-fA-F_]+/) || matchAt(/^\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/))) {
      emit('num', m); i += m.length; continue;
    }

    // 标识符 / 关键字
    const identRe = ['bash', 'powershell', 'mermaid'].includes(lang)
      ? /^[^\W\d][\w-]*/u : /^[^\W\d]\w*/u;
    if ((m = matchAt(identRe))) {
      const word = m;
      const lower = word.toLowerCase();
      const after = source.slice(i + word.length);
      const nextNonSpace = (after.match(/^\s*(\S)/) || [])[1] || '';
      let type = null;
      if (lang === 'env') {
        if (/^\s*=/.test(after)) type = 'prop';
      } else if (lang === 'gitignore') {
        type = null;
      } else if (lang === 'python') {
        if (prev === 'def') type = 'fn';
        else if (prev === 'class') type = 'type';
        else if (HL_KEYWORDS.python.has(word)) type = 'kw';
        else if (word === 'self' || word === 'cls') type = 'var';
        else if (HL_BUILTINS.python.has(word)) type = 'builtin';
        else if (nextNonSpace === '(') type = 'fn';
        else if (/^[A-Z]/.test(word)) type = 'type';
      } else if (lang === 'bash') {
        if (HL_KEYWORDS.bash.has(word)) type = 'kw';
        else if (/^\s*=/.test(after) && !after.startsWith('==')) type = 'var';
        else if (HL_BUILTINS.bash.has(word)) type = 'builtin';
        else if (nextNonSpace === '(') type = 'fn';
      } else if (lang === 'sql') {
        if (HL_KEYWORDS.sql.has(word.toUpperCase())) type = 'kw';
        else if (HL_BUILTINS.sql.has(word.toUpperCase())) type = 'type';
        else if (nextNonSpace === '(') type = 'fn';
      } else if (lang === 'powershell') {
        if (HL_KEYWORDS.powershell.has(lower)) type = 'kw';
        else if (/^[A-Z][a-z]+-[A-Z]/.test(word)) type = 'fn'; // Verb-Noun cmdlet
        else if (nextNonSpace === '(') type = 'fn';
      } else if (lang === 'mermaid') {
        if (HL_KEYWORDS.mermaid.has(word)) type = 'kw';
        else if (/^[A-Z]/.test(word)) type = 'type';
      }
      emit(type, word); i += word.length; continue;
    }

    // 其余单字符（运算符/标点）原样输出
    emit(null, ch); i += 1;
  }
  return out;
}
/* highlight:end */

/* ---------------- 代码块：折叠 + 复制 ----------------
   数据里只需裸 <pre><code class="language-python">…</code></pre>，
   这里自动包装出语言标识、折叠与复制按钮。 */

const CHEV = '<svg class="chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

function enhanceCodeBlocks(root, opts) {
  const startCollapsed = !(opts && opts.expanded);
  root.querySelectorAll('pre').forEach((pre) => {
    if (pre.parentElement && pre.parentElement.classList.contains('code-block')) return;
    const code = pre.querySelector('code');
    let lang = '';
    if (code) {
      const m = (code.className || '').match(/language-([\w+-]+)/);
      if (m) lang = m[1];
    }
    // 先保存原文再高亮：复制永远用原文，高亮只包 span 不改文本
    const originalText = code ? code.textContent : pre.textContent;
    if (code && lang) code.innerHTML = highlightCode(originalText, lang);
    const wrap = document.createElement('div');
    wrap.className = 'code-block' + (startCollapsed ? ' collapsed' : '');
    const head = document.createElement('div');
    head.className = 'code-head';
    const lineCount = originalText.replace(/\n$/, '').split('\n').length;
    head.innerHTML =
      '<span class="code-lang">' + escapeHtml(lang || 'code') + ' · ' + lineCount + ' 行</span>' +
      '<button type="button" class="code-tool-btn code-copy">' + COPY_ICON + '复制</button>' +
      '<button type="button" class="code-tool-btn code-fold" aria-expanded="' +
      String(!startCollapsed) + '">' + CHEV + (startCollapsed ? '展开' : '折叠') + '</button>';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(head);
    wrap.appendChild(pre);

    head.querySelector('.code-fold').addEventListener('click', (e) => {
      const collapsed = wrap.classList.toggle('collapsed');
      const btn = e.currentTarget;
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.innerHTML = CHEV + (collapsed ? '展开' : '折叠');
    });
    head.querySelector('.code-copy').addEventListener('click', async () => {
      const text = originalText;
      try {
        await navigator.clipboard.writeText(text);
        toast('代码已复制');
      } catch (err) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); toast('代码已复制'); }
        catch (e2) { toast('复制失败，请手动选择'); }
        ta.remove();
      }
    });
  });
}

/* 轻量 Markdown 预览渲染（覆盖笔记常用语法；正式渲染在构建时完成） */
function renderInlinePreview(text) {
  const codes = [];
  text = text.replace(/(`+)(.+?)\1/g, (m, ticks, code) => {
    codes.push('<code>' + escapeHtml(code) + '</code>');
    return '\x00' + (codes.length - 1) + '\x00';
  });
  text = escapeHtml(text);
  text = text.replace(/&lt;(\/?)(u|sup|sub)&gt;/g, '<$1$2>');
  // 白名单还原颜色 span：仅 style="color:#hex" / "background-color:#hex"（3/6 位十六进制）
  text = text.replace(/&lt;span style=&quot;(color|background-color):(#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?)&quot;&gt;/g,
    '<span style="$1:$2">');
  text = text.replace(/&lt;\/span&gt;/g, '</span>');
  text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1">');
  text = text.replace(/\[([^\]]+)\]\((https?:[^)]+|#[^)]*|\/[^)]*)\)/g,
    '<a href="$2" target="_blank" rel="noopener">$1</a>');
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/~~(.+?)~~/g, '<del>$1</del>');
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
  codes.forEach((c, i) => { text = text.replace('\x00' + i + '\x00', c); });
  return text;
}

function renderMarkdownPreview(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isTableSep = (s) => /^\|?[\s:|-]+\|?$/.test(s) && s.includes('-');
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { i++; continue; }
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+-]*)\s*$/);
    if (fence) {
      const buf = []; i++;
      while (i < lines.length && !/^\s*(```+|~~~+)\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++;
      const cls = fence[2] ? ' class="language-' + escapeHtml(fence[2]) + '"' : '';
      out.push('<pre><code' + cls + '>' + escapeHtml(buf.join('\n')) + '</code></pre>');
      continue;
    }
    const h = t.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { out.push('<h' + h[1].length + '>' + renderInlinePreview(h[2]) + '</h' + h[1].length + '>'); i++; continue; }
    if (/^(\*\*\*+|---+|___+)$/.test(t) && !(i + 1 < lines.length && isTableSep(lines[i + 1].trim()))) {
      out.push('<hr>'); i++; continue;
    }
    if (t.startsWith('>')) {
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) buf.push(lines[i++].trim().replace(/^>\s?/, ''));
      out.push('<blockquote>' + renderMarkdownPreview(buf.join('\n')) + '</blockquote>');
      continue;
    }
    if (t.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1].trim())) {
      const row = (s) => s.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = row(t); i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(row(lines[i++].trim()));
      out.push('<table><thead><tr>' + head.map((c) => '<th>' + renderInlinePreview(c) + '</th>').join('') +
        '</tr></thead><tbody>' + rows.map((r) => '<tr>' + head.map((_, k) =>
          '<td>' + renderInlinePreview(r[k] || '') + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    const listItem = line.match(/^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/);
    if (listItem) {
      const ordered = /\d/.test(listItem[2][0]);
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/);
        if (!m) break;
        items.push({ indent: m[1].length, text: m[3] }); i++;
      }
      const base = items[0].indent;
      out.push('<' + (ordered ? 'ol' : 'ul') + '>' + items.map((it) => {
        const task = it.text.match(/^\[([ xX])\]\s+(.*)$/);
        const body = task
          ? '<input type="checkbox" disabled' + (task[1].toLowerCase() === 'x' ? ' checked' : '') + '> ' +
            renderInlinePreview(task[2])
          : renderInlinePreview(it.text);
        return '<li' + (it.indent > base ? ' style="margin-left:' + (it.indent - base) * 10 + 'px"' : '') + '>' +
          body + '</li>';
      }).join('') + '</' + (ordered ? 'ol' : 'ul') + '>');
      continue;
    }
    const buf = [t]; i++;
    while (i < lines.length && lines[i].trim() &&
           !/^\s*(```|~~~)/.test(lines[i]) && !/^#{1,6}\s/.test(lines[i].trim()) &&
           !lines[i].trim().startsWith('>') && !/^(\s*)([-*+]|\d{1,3}[.)])\s+/.test(lines[i])) {
      buf.push(lines[i++].trim());
    }
    out.push('<p>' + renderInlinePreview(buf.join(' ')) + '</p>');
  }
  return out.join('\n');
}

let previewTimer = null;

/* ---------------- VSCode 外壳：活动栏 / 侧边栏 / 标签页 / 状态栏 / 主题 ---------------- */
const isMobile = () => window.matchMedia('(max-width: 900px)').matches;
function setPanel(panel, opts) {
  state.panel = panel;
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.dataset.panel !== panel; });
  document.querySelectorAll('.act-btn[data-panel]').forEach((b) =>
    b.classList.toggle('active', b.dataset.panel === panel && !document.body.classList.contains('sidebar-collapsed')));
  if (!(opts && opts.keepClosed)) {
    document.body.classList.remove('sidebar-collapsed');
    if (isMobile()) { document.body.classList.add('sidebar-open'); els.scrim.hidden = false; }
  }
}
function closeSidebarMobile() {
  document.body.classList.remove('sidebar-open');
  els.scrim.hidden = true;
}
document.querySelectorAll('.act-btn[data-panel]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const panel = btn.dataset.panel;
    if (isMobile()) {
      if (state.panel === panel && document.body.classList.contains('sidebar-open')) closeSidebarMobile();
      else setPanel(panel);
    } else if (state.panel === panel && !document.body.classList.contains('sidebar-collapsed')) {
      document.body.classList.add('sidebar-collapsed');
      btn.classList.remove('active');
    } else setPanel(panel);
  });
});
document.querySelectorAll('.act-btn[data-route]').forEach((btn) => {
  btn.addEventListener('click', () => { closeSidebarMobile(); location.hash = btn.dataset.route; });
});
els.scrim.addEventListener('click', closeSidebarMobile);

/* 分类树（资源管理器） */
function renderCatTree() {
  if (!state.index) return;
  const q = state.treeFilter.trim().toLowerCase();
  const cur = state.route && state.route.name === 'post' ? state.route : null;
  let any = false;
  els.catTree.innerHTML = state.index.categories.map((c) => {
    let posts = publishedPosts().filter((p) => p.category === c.slug);
    if (q) posts = posts.filter((p) => p.title.toLowerCase().includes(q));
    if (q && !posts.length) return '';
    any = true;
    const open = q ? true : (state.expandedCats[c.slug] != null
      ? state.expandedCats[c.slug] : (cur ? cur.category === c.slug : c === state.index.categories[0]));
    return '<div class="tree-cat' + (open ? ' open' : '') + '" data-cat="' + c.slug + '">' +
      '<button class="tree-cat-head" type="button" data-toggle="' + c.slug + '">' +
      '<svg class="chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>' +
      escapeHtml(c.name) + '<span class="count">' + c.count + '</span>' +
      '<span class="open-cat" data-open-cat="' + c.slug + '" title="打开分类页">打开</span></button>' +
      '<div class="tree-posts">' + posts.map((p) =>
        '<button class="tree-post' + (cur && cur.category === p.category && cur.slug === p.slug ? ' active' : '') +
        '" type="button" data-cat="' + p.category + '" data-slug="' + p.slug + '" title="' + escapeHtml(p.title) + '">' +
        escapeHtml(p.title) + '</button>').join('') + '</div></div>';
  }).join('') || '<div class="tree-empty">无匹配文章</div>';
  const active = els.catTree.querySelector('.tree-post.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}
els.catTree.addEventListener('click', (e) => {
  const openCat = e.target.closest('[data-open-cat]');
  if (openCat) { e.stopPropagation(); closeSidebarMobile(); location.hash = '#/category/' + openCat.dataset.openCat; return; }
  const post = e.target.closest('.tree-post');
  if (post) { closeSidebarMobile(); location.hash = '#/post/' + post.dataset.cat + '/' + post.dataset.slug; return; }
  const head = e.target.closest('[data-toggle]');
  if (head) {
    const slug = head.dataset.toggle;
    const wrap = head.closest('.tree-cat');
    state.expandedCats[slug] = !wrap.classList.contains('open');
    wrap.classList.toggle('open', state.expandedCats[slug]);
  }
});
els.treeFilter.addEventListener('input', () => { state.treeFilter = els.treeFilter.value; renderCatTree(); });

function renderTagCloud() {
  if (!state.index) return;
  els.tagCloud.innerHTML = state.index.tags.map((t) =>
    '<a class="tag-chip" href="#/tag/' + encodeURIComponent(t.tag) + '">' +
    escapeHtml(t.tag) + ' · ' + t.count + '</a>').join('') || '<div class="tree-empty">暂无标签</div>';
}
els.tagCloud.addEventListener('click', (e) => { if (e.target.closest('a')) closeSidebarMobile(); });

/* 大纲面板 */
function renderOutline() {
  els.outlineList.innerHTML = state.headings.length
    ? state.headings.map((h) =>
        '<button class="outline-item level-' + h.level + '" data-target="' + h.id + '">' +
        escapeHtml(h.text) + '</button>').join('')
    : '<div class="outline-empty">打开一篇文章后，这里显示它的大纲。</div>';
}
els.outlineList.addEventListener('click', (e) => {
  const btn = e.target.closest('.outline-item');
  if (!btn) return;
  const target = document.getElementById(btn.dataset.target);
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  closeSidebarMobile();
});
function setActiveOutline(id) {
  els.outlineList.querySelectorAll('.outline-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.target === id);
  });
}
let spyRaf = null;
els.main.addEventListener('scroll', () => {
  updateStatusEdit();
  if (spyRaf) return;
  spyRaf = requestAnimationFrame(() => {
    spyRaf = null;
    if (!state.headings.length) return;
    const mainTop = els.main.getBoundingClientRect().top;
    let current = state.headings[0].id;
    for (const h of state.headings) {
      const el = document.getElementById(h.id);
      if (!el) continue;
      if (el.getBoundingClientRect().top - mainTop <= 90) current = h.id; else break;
    }
    setActiveOutline(current);
  });
}, { passive: true });

/* 标签页：{route, title} 存 localStorage，切换即改 hash */
function routeHash(r) {
  if (r.name === 'category') return '#/category/' + r.category;
  if (r.name === 'post') return '#/post/' + r.category + '/' + r.slug;
  if (r.name === 'tags') return '#/tags';
  if (r.name === 'tag') return '#/tag/' + encodeURIComponent(r.tag);
  if (r.name === 'admin') return '#/admin';
  return '#/';
}
function tabTitle(r) {
  if (r.name === 'home') return '首页';
  if (r.name === 'admin') return '管理';
  if (r.name === 'tags') return '标签';
  if (r.name === 'tag') return '标签：' + r.tag;
  if (r.name === 'category') { const c = categoryOf(r.category); return c ? c.name : r.category; }
  if (r.name === 'post') {
    const p = state.index.posts.find((x) => x.category === r.category && x.slug === r.slug);
    return p ? p.title : r.slug;
  }
  return '代码回音';
}
function saveTabs() {
  try { localStorage.setItem('blog-tabs', JSON.stringify(state.tabs.slice(-20))); } catch (e) {}
}
function loadTabs() {
  try {
    const raw = JSON.parse(localStorage.getItem('blog-tabs') || '[]');
    if (Array.isArray(raw)) state.tabs = raw.filter((t) => t && t.route && t.title).slice(-20);
  } catch (e) { state.tabs = []; }
}
function syncTabs() {
  const hash = routeHash(state.route);
  const title = tabTitle(state.route);
  const existing = state.tabs.find((t) => t.route === hash);
  if (existing) existing.title = title;
  else state.tabs.push({ route: hash, title });
  saveTabs();
  els.tabbar.innerHTML = state.tabs.map((t) =>
    '<div class="editor-tab' + (t.route === hash ? ' active' : '') + '" role="tab" draggable="true" data-route="' +
    escapeHtml(t.route) + '" title="' + escapeHtml(t.title) + '">' +
    '<span class="tab-title">' + escapeHtml(t.title) + '</span>' +
    (t.route === '#/' ? '' :
      '<button class="tab-close" type="button" data-close="' + escapeHtml(t.route) +
      '" aria-label="关闭标签页">×</button>') + '</div>').join('');
  const active = els.tabbar.querySelector('.editor-tab.active');
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
/* 标签页拖动排序 */
let dragTabRoute = null;
els.tabbar.addEventListener('dragstart', (e) => {
  const tab = e.target.closest('.editor-tab');
  if (!tab) return;
  dragTabRoute = tab.dataset.route;
  tab.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', dragTabRoute); } catch (err) {}
});
els.tabbar.addEventListener('dragover', (e) => {
  if (!dragTabRoute) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const tab = e.target.closest('.editor-tab');
  els.tabbar.querySelectorAll('.editor-tab').forEach((t) =>
    t.classList.toggle('drag-over', t === tab && t.dataset.route !== dragTabRoute));
});
els.tabbar.addEventListener('drop', (e) => {
  e.preventDefault();
  const tab = e.target.closest('.editor-tab');
  if (dragTabRoute && tab && tab.dataset.route !== dragTabRoute) {
    const from = state.tabs.findIndex((t) => t.route === dragTabRoute);
    const to = state.tabs.findIndex((t) => t.route === tab.dataset.route);
    if (from > -1 && to > -1) {
      const rect = tab.getBoundingClientRect();
      const after = e.clientX > rect.left + rect.width / 2;
      const [moved] = state.tabs.splice(from, 1);
      let insert = state.tabs.findIndex((t) => t.route === tab.dataset.route);
      if (after) insert++;
      state.tabs.splice(insert, 0, moved);
      saveTabs(); syncTabs();
    }
  }
  dragTabRoute = null;
});
els.tabbar.addEventListener('dragend', () => {
  dragTabRoute = null;
  els.tabbar.querySelectorAll('.editor-tab').forEach((t) =>
    t.classList.remove('dragging', 'drag-over'));
});
els.tabbar.addEventListener('click', (e) => {
  const close = e.target.closest('[data-close]');
  if (close) {
    e.stopPropagation();
    const route = close.dataset.close;
    const idx = state.tabs.findIndex((t) => t.route === route);
    state.tabs = state.tabs.filter((t) => t.route !== route);
    saveTabs();
    if (route === routeHash(state.route)) {
      const next = state.tabs[Math.min(idx, state.tabs.length - 1)];
      location.hash = next ? next.route : '#/';
      if (!next) syncTabs();
    } else syncTabs();
    return;
  }
  const tab = e.target.closest('.editor-tab');
  if (tab && tab.dataset.route !== routeHash(state.route)) location.hash = tab.dataset.route;
});


/* 标签页右键菜单：关闭其他/左侧/右侧/全部（首页特殊：不被批量关闭） */
const tabMenu = document.createElement('div');
tabMenu.className = 'tab-context-menu';
tabMenu.hidden = true;
document.body.appendChild(tabMenu);
function hideTabMenu() { tabMenu.hidden = true; }
function closeTabsWhere(keepFn, focusRoute) {
  const cur = routeHash(state.route);
  state.tabs = state.tabs.filter((t) => t.route === '#/' || keepFn(t));
  if (!state.tabs.length) state.tabs = [{ route: '#/', title: '首页' }];
  saveTabs();
  if (!state.tabs.some((t) => t.route === cur)) {
    location.hash = focusRoute && state.tabs.some((t) => t.route === focusRoute)
      ? focusRoute : state.tabs[state.tabs.length - 1].route;
  } else syncTabs();
}
els.tabbar.addEventListener('contextmenu', (e) => {
  const tab = e.target.closest('.editor-tab');
  if (!tab) return;
  e.preventDefault();
  const route = tab.dataset.route;
  const idx = state.tabs.findIndex((t) => t.route === route);
  const isHome = route === '#/';
  const postMatch = route.match(/^#\/post\/([^/]+)\/(.+)$/);
  const items = [
    ['刷新', () => {
      if (!postMatch) return;
      state.postCache.delete(postMatch[1] + '/' + decodeURIComponent(postMatch[2]));
      if (route === routeHash(state.route)) renderPost(postMatch[1], decodeURIComponent(postMatch[2]));
      else toast('已清除缓存，下次打开重新拉取');
    }, !postMatch],
    ['关闭', () => closeTabsWhere((t) => t.route !== route), isHome],
    ['关闭其他', () => closeTabsWhere((t) => t.route === route, route), false],
    ['关闭左侧', () => closeTabsWhere((t) => state.tabs.indexOf(t) >= idx, route),
      !state.tabs.slice(0, idx).some((t) => t.route !== '#/')],
    ['关闭右侧', () => closeTabsWhere((t) => state.tabs.indexOf(t) <= idx, route),
      !state.tabs.slice(idx + 1).some((t) => t.route !== '#/')],
    ['关闭全部', () => closeTabsWhere(() => false, '#/'), false],
  ];
  const copyItem = postMatch
    ? '<button type="button" data-copy-md="1">复制为 MD 格式</button>' : '';
  const itemBtn = (label, i) =>
    '<button type="button" data-i="' + i + '"' + (items[i][2] ? ' disabled' : '') + '>' +
    label + (label === '关闭' && isHome ? '（首页常驻）' : '') + '</button>';
  tabMenu.innerHTML = itemBtn(items[0][0], 0) + copyItem +
    items.slice(1).map(([label], j) => itemBtn(label, j + 1)).join('');
  tabMenu.hidden = false;
  const mw = 190, mh = (items.length + (postMatch ? 1 : 0)) * 34 + 8;
  tabMenu.style.left = Math.min(e.clientX, innerWidth - mw - 8) + 'px';
  tabMenu.style.top = Math.min(e.clientY, innerHeight - mh - 8) + 'px';
  tabMenu.querySelectorAll('button[data-i]').forEach((btn) =>
    btn.addEventListener('click', () => { hideTabMenu(); items[+btn.dataset.i][1](); }));
  const copyBtn = tabMenu.querySelector('button[data-copy-md]');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    hideTabMenu();
    const key = postMatch[1] + '/' + decodeURIComponent(postMatch[2]);
    try {
      const post = state.postCache.get(key) ||
        await fetchJson('data/posts/' + key + '.json');
      state.postCache.set(key, post);
      await navigator.clipboard.writeText('# ' + post.title + '\n\n' + (post.markdown || ''));
      toast('已复制为 MD 格式');
    } catch (err) { toast('复制失败：' + err.message); }
  });
});
document.addEventListener('click', (e) => { if (!tabMenu.contains(e.target)) hideTabMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTabMenu(); });
window.addEventListener('resize', hideTabMenu);

/* 状态栏 */
function renderStatus() {
  if (!state.index) return;
  els.statusCount.textContent = publishedPosts().length + ' 篇文章';
  const r = state.route || { name: 'home' };
  els.statusContext.textContent =
    r.name === 'post' && state.currentPost ? tabTitle(r) :
    r.name === 'category' ? '分类：' + tabTitle(r) :
    r.name === 'tag' ? tabTitle(r) :
    r.name === 'admin' ? '管理' : r.name === 'tags' ? '标签' : '首页';
  const themeName = { light: '亮色', dark: '暗色', eye: '护眼' }[document.documentElement.dataset.theme] || '亮色';
  $('statusTheme').textContent = '◐ ' + themeName;
}

/* 主题：亮色 -> 暗色 -> 护眼 轮换 */
function cycleTheme() {
  const order = ['light', 'dark', 'eye'];
  const cur = document.documentElement.dataset.theme;
  const next = order[(order.indexOf(cur) + 1) % order.length];
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('blog-theme', next); } catch (e) {}
  renderStatus();
}
$('themeBtn').addEventListener('click', cycleTheme);
$('statusTheme').addEventListener('click', cycleTheme);
$('statusRedeploy').addEventListener('click', () => redeploy());
$('statusEdit').addEventListener('click', () => { if (state.currentPost) openEditorFor(state.currentPost); });
function updateStatusEdit() {
  $('statusEdit').hidden = !(state.currentPost && els.main.scrollTop > 240);
}

/* 文章工具区：字体缩放（80%–150%，默认 100%，记住上次选择） */
const FONT_SCALE_MIN = 80;
const FONT_SCALE_MAX = 150;
const FONT_SCALE_STEP = 5;
function normalizeFontScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 100;
  const snapped = Math.round(n / FONT_SCALE_STEP) * FONT_SCALE_STEP;
  return Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, snapped));
}
let articleFontScale = 100;
try {
  articleFontScale = normalizeFontScale(localStorage.getItem('blog-article-font-scale') || 100);
} catch (e) {}
function applyArticleFontScale(value, save) {
  articleFontScale = normalizeFontScale(value);
  document.documentElement.style.setProperty(
    '--article-font-scale', String(articleFontScale / 100));
  $('fontScaleRange').value = String(articleFontScale);
  $('fontScaleValue').textContent = articleFontScale + '%';
  $('fontScaleDown').disabled = articleFontScale <= FONT_SCALE_MIN;
  $('fontScaleUp').disabled = articleFontScale >= FONT_SCALE_MAX;
  $('fontScaleReset').disabled = articleFontScale === 100;
  if (save) {
    try { localStorage.setItem('blog-article-font-scale', String(articleFontScale)); } catch (e) {}
  }
}
applyArticleFontScale(articleFontScale, false);
$('fontScaleRange').addEventListener('input', (e) => applyArticleFontScale(e.target.value, true));
$('fontScaleDown').addEventListener('click', () =>
  applyArticleFontScale(articleFontScale - FONT_SCALE_STEP, true));
$('fontScaleUp').addEventListener('click', () =>
  applyArticleFontScale(articleFontScale + FONT_SCALE_STEP, true));
$('fontScaleReset').addEventListener('click', () => applyArticleFontScale(100, true));

function closeArticleTools() {
  document.body.classList.remove('article-tools-open');
  els.articleToolsToggle.setAttribute('aria-expanded', 'false');
  els.articleToolsToggle.setAttribute('aria-label', '打开文章工具');
}
function updateArticleToolsVisibility() {
  const isPost = !!(state.route && state.route.name === 'post');
  els.articleTools.hidden = !isPost;
  els.articleToolsToggle.hidden = !isPost;
  if (!isPost) closeArticleTools();
}
els.articleToolsToggle.addEventListener('click', () => {
  const open = document.body.classList.toggle('article-tools-open');
  els.articleToolsToggle.setAttribute('aria-expanded', String(open));
  els.articleToolsToggle.setAttribute('aria-label', open ? '关闭文章工具' : '打开文章工具');
});
$('articleToolsClose').addEventListener('click', closeArticleTools);
document.addEventListener('click', (e) => {
  if (document.body.classList.contains('article-tools-open') &&
      !els.articleTools.contains(e.target) &&
      !els.articleToolsToggle.contains(e.target)) {
    closeArticleTools();
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    setPanel('search');
    els.searchInput.focus(); els.searchInput.select();
  }
  if (e.key === 'Escape') { closeSidebarMobile(); closeArticleTools(); }
});

/* ---------------- 前台页面 ---------------- */
function renderHome() {
  const { blog, categories } = state.index;
  const latest = [...publishedPosts()]
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.order - a.order).slice(0, 20);
  els.view.innerHTML =
    '<section class="card hero"><h1>' + escapeHtml(blog.name) + '</h1><p>' +
    escapeHtml(blog.subtitle) + '</p><div class="hero-stats"><span><b>' +
    publishedPosts().length + '</b> 篇文章</span><span><b>' + categories.length +
    '</b> 个分类</span></div></section>' +
    '<h2 class="section-title">分类</h2><div class="cat-grid">' +
    categories.map((c) =>
      '<a class="card cat-card" href="#/category/' + c.slug + '"><h3>' + escapeHtml(c.name) +
      '</h3><p>' + escapeHtml(c.desc || '') + '</p><div class="cat-count">共 ' + c.count + ' 篇</div></a>'
    ).join('') + '</div>' +
    '<h2 class="section-title">最新文章</h2>' + titleFilterHtml('fltLatest', '按标题过滤全部文章…') +
    '<div id="latestList">' + postListHtml(latest, true) + '</div>' +
    '<footer class="page-footer">' + escapeHtml(blog.name) + ' · ' + escapeHtml(blog.subtitle) + '</footer>';
  bindTitleFilter('fltLatest',
    () => [...publishedPosts()].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.order - a.order),
    (posts, q) => { $('latestList').innerHTML = postListHtml(q ? posts : posts.slice(0, 20), true); });
}
function renderCategory(slug) {
  const cat = categoryOf(slug);
  if (!cat) { els.view.innerHTML = '<p class="load-error">分类不存在</p>'; return; }
  const posts = publishedPosts().filter((p) => p.category === slug);
  els.view.innerHTML =
    '<section class="card list-head"><h1>' + escapeHtml(cat.name) + '</h1><p>' +
    escapeHtml(cat.desc || '') + '（共 ' + posts.length + ' 篇）</p></section>' +
    titleFilterHtml('fltCatPosts', '按标题过滤本分类…') +
    '<div id="catPostList"></div>';
  const catPager = mountPagedList('catPostList', (pagePosts) => postListHtml(pagePosts, false));
  catPager.setItems(posts);
  bindTitleFilter('fltCatPosts', () => posts, (list) => catPager.setItems(list));
}
function renderTags() {
  els.view.innerHTML = '<section class="card list-head"><h1>标签</h1></section>' +
    '<div class="card" style="padding:22px">' +
    (state.index.tags.map((t) =>
      '<a class="tag-chip" href="#/tag/' + encodeURIComponent(t.tag) + '">' +
      escapeHtml(t.tag) + ' · ' + t.count + '</a>').join('') || '<p class="loading">暂无标签</p>') + '</div>';
}
function renderTag(tag) {
  const posts = publishedPosts().filter((p) => (p.tags || []).includes(tag));
  els.view.innerHTML = '<section class="card list-head"><h1>标签：' + escapeHtml(tag) +
    '</h1><p>共 ' + posts.length + ' 篇</p></section>' +
    titleFilterHtml('fltTagPosts', '按标题过滤本标签…') +
    '<div id="tagPostList"></div>';
  const tagPager = mountPagedList('tagPostList', (pagePosts) => postListHtml(pagePosts, true));
  tagPager.setItems(posts);
  bindTitleFilter('fltTagPosts', () => posts, (list) => tagPager.setItems(list));
}

async function renderPost(category, slug) {
  const seq = ++state.loadSeq;
  const cacheKey = category + '/' + slug;
  const cached = state.postCache.get(cacheKey);
  if (!cached) els.view.innerHTML = '<p class="loading">正在加载文章…</p>';
  try {
    const post = cached || await fetchJson('data/posts/' + cacheKey + '.json');
    if (seq !== state.loadSeq) return;
    state.postCache.set(cacheKey, post);
    state.currentPost = post;
    document.title = post.title + ' · 代码回音';
    const cat = categoryOf(category);
    const pn = (q, label, cls) => q
      ? '<a class="card ' + cls + '" href="' + postHref(q) + '"><div class="pn-label">' + label +
        '</div>' + escapeHtml(q.title) + '</a>'
      : '<span class="pn-empty"></span>';
    const hasH1 = /^\s*<h1[ >]/.test(post.html || '');
    els.view.innerHTML =
      '<article class="card body-card">' +
      '<div class="note-meta post-meta-top"><span class="meta-item">分类 <b><a href="#/category/' + category + '">' +
      escapeHtml(cat ? cat.name : category) + '</a></b></span>' +
      (post.date ? '<span class="meta-item">日期 <b>' + escapeHtml(post.date) + '</b></span>' : '') + '</div>' +
      (hasH1 ? '' : '<h1 class="note-title">' + escapeHtml(post.title) + '</h1>') +
      '<div id="noteBody" class="note-body">' + post.html + '</div></article>' +
      '<div class="prev-next">' + pn(post.prev, '← 上一篇', '') + pn(post.next, '下一篇 →', 'pn-next') + '</div>' +
      '<footer class="page-footer">代码回音 · 记录学习，听见回音</footer>';
    enhanceCodeBlocks($('noteBody'));
    state.headings = post.headings || [];
    renderOutline(); renderCatTree(); renderStatus(); updateStatusEdit();
    els.main.scrollTop = 0;
  } catch (err) {
    if (seq !== state.loadSeq) return;
    els.view.innerHTML = '<p class="load-error">文章加载失败（' + escapeHtml(err.message) + '）</p>';
  }
}

/* ---------------- 路由 ---------------- */
function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean)
    .map(decodeURIComponent);
  if (!parts.length) return { name: 'home' };
  if (parts[0] === 'category' && parts[1]) return { name: 'category', category: parts[1] };
  if (parts[0] === 'post' && parts[1] && parts[2]) return { name: 'post', category: parts[1], slug: parts[2] };
  if (parts[0] === 'tags') return { name: 'tags' };
  if (parts[0] === 'tag' && parts[1]) return { name: 'tag', tag: parts[1] };
  if (parts[0] === 'admin') return { name: 'admin' };
  return { name: 'home' };
}
function route() {
  if (!state.index) return;
  state.route = parseRoute();
  if (state.route.name !== 'post') {
    state.currentPost = null; state.headings = [];
    els.main.scrollTop = 0;
    document.title = '代码回音';
    renderOutline();
  }
  document.querySelectorAll('.act-btn[data-route]').forEach((b) =>
    b.classList.toggle('active', b.dataset.route === routeHash(state.route)));
  syncTabs(); renderCatTree(); renderTagCloud(); renderStatus(); updateStatusEdit();
  updateArticleToolsVisibility();
  const r = state.route;
  if (r.name === 'home') renderHome();
  else if (r.name === 'category') renderCategory(r.category);
  else if (r.name === 'tags') renderTags();
  else if (r.name === 'tag') renderTag(r.tag);
  else if (r.name === 'admin') renderAdmin();
  else if (r.name === 'post') renderPost(r.category, r.slug);
}
window.addEventListener('hashchange', route);

/* ---------------- 搜索 ---------------- */
function ensureSearchIndex() {
  if (state.searchIndex) return Promise.resolve(state.searchIndex);
  if (!state.searchLoading) {
    state.searchLoading = fetchJson('data/search.json')
      .then((d) => { state.searchIndex = d; return d; })
      .catch(() => { state.searchLoading = null; return []; });
  }
  return state.searchLoading;
}
function highlight(text, query) {
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0) return escapeHtml(text);
  return escapeHtml(text.slice(0, i)) + '<mark>' + escapeHtml(text.slice(i, i + query.length)) +
    '</mark>' + escapeHtml(text.slice(i + query.length));
}
function closeSearch() { state.searchActive = -1; }
let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const q = els.searchInput.value.trim();
    if (!q) { els.searchResults.innerHTML = '<div class="search-empty">输入关键词搜索标题与正文</div>'; return; }
    const index = await ensureSearchIndex();
    const hits = index.filter((it) =>
      it.title.toLowerCase().includes(q.toLowerCase()) ||
      it.text.toLowerCase().includes(q.toLowerCase())).slice(0, 20);
    els.searchResults.innerHTML = hits.length ? hits.map((it) => {
      const i = it.text.toLowerCase().indexOf(q.toLowerCase());
      const snippet = i >= 0 ? it.text.slice(Math.max(0, i - 30), i + 70).replace(/\n/g, ' ') : '';
      return '<button class="search-item" data-cat="' + it.category + '" data-slug="' + it.slug +
        '"><div class="s-title">' + highlight(it.title, q) + '</div>' +
        (snippet ? '<div class="s-snippet">' + highlight(snippet, q) + '</div>' : '') + '</button>';
    }).join('') : '<div class="search-empty">无结果</div>';
    state.searchActive = -1;
  }, 200);
});
els.searchResults.addEventListener('click', (e) => {
  const btn = e.target.closest('.search-item');
  if (!btn) return;
  closeSidebarMobile();
  location.hash = '#/post/' + btn.dataset.cat + '/' + btn.dataset.slug;
});

/* ---------------- 密码 / API ---------------- */
let passwordResolve = null;
function storedPassword() {
  try { return sessionStorage.getItem('edit-password') || ''; } catch (e) { return ''; }
}
function askPassword() {
  const existing = storedPassword();
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    passwordResolve = resolve;
    editorEls.pw.value = '';
    editorEls.pwModal.hidden = false;
    editorEls.pw.focus();
  });
}
function closePassword(value) {
  editorEls.pwModal.hidden = true;
  if (passwordResolve) { passwordResolve(value); passwordResolve = null; }
}
$('btnPasswordCancel').addEventListener('click', () => closePassword(''));
$('btnPasswordOk').addEventListener('click', () => {
  const v = editorEls.pw.value;
  if (v) { try { sessionStorage.setItem('edit-password', v); } catch (e) {} }
  closePassword(v);
});
editorEls.pw.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btnPasswordOk').click();
  if (e.key === 'Escape') closePassword('');
});
function forgetPassword() { try { sessionStorage.removeItem('edit-password'); } catch (e) {} }

async function postJson(url, payload) {
  const res = await fetch(url, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  let data = {};
  try { data = await res.json(); } catch (e) {}
  return { status: res.status, data };
}
async function adminCall(action, payload) {
  const pw = await askPassword();
  if (!pw) return null;
  const { status, data } = await postJson('/api/admin', { password: pw, action, ...payload });
  if (status === 401) { forgetPassword(); toast('密码错误'); return null; }
  if (status !== 200 || !data.ok) { toast('操作失败：' + (data.error || ('HTTP ' + status))); return null; }
  if (data.warning) toast(data.warning);
  return data;
}
async function redeploy() {
  const pw = await askPassword();
  if (!pw) return;
  const { status, data } = await postJson('/api/redeploy', { password: pw });
  if (status === 401) { forgetPassword(); toast('密码错误'); return; }
  toast(status === 200 && data.ok ? '已触发重新部署' : '重新部署失败：' + (data.error || status));
}
/* 部署轮询：反复拉 index.json 直到 predicate 成立或超时 */
async function pollIndex(predicate, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 150000);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    try {
      const idx = await fetchJson('data/index.json?t=' + Date.now());
      if (predicate(idx)) { state.index = idx; return true; }
    } catch (e) { /* 部署期间短暂失败，继续 */ }
  }
  return false;
}
async function refreshIndex() {
  state.postCache.clear();
  state.index = await fetchJson('data/index.json?t=' + Date.now());
  state.searchIndex = null; state.searchLoading = null;
  renderCatTree(); renderTagCloud(); renderStatus();
}

/* ---------------- 管理面板 ---------------- */
/* 操作进行中：禁用按钮并显示 loading，防止重复点击。返回恢复函数。 */
function setBusy(btn, busyText) {
  if (!btn) return () => {};
  const scope = btn.closest('.admin-row') || btn.parentElement;
  const btns = scope ? [...scope.querySelectorAll('button')] : [btn];
  const orig = btn.innerHTML;
  btns.forEach((b) => { b.disabled = true; });
  btn.classList.add('is-loading');
  if (busyText) btn.textContent = busyText;
  return () => {
    btns.forEach((b) => { b.disabled = false; });
    btn.classList.remove('is-loading');
    btn.innerHTML = orig;
  };
}

async function renderAdmin() {
  const pw = await askPassword();
  if (!pw) { location.hash = '#/'; return; }
  const { categories, posts } = state.index;
  const f = state.adminFilter;
  const filteredPosts = () => posts.filter((p) =>
    (!f.category || p.category === f.category) &&
    (!f.status || p.status === f.status) &&
    (!f.title || p.title.toLowerCase().includes(f.title)));
  els.view.innerHTML =
    '<div class="admin-head"><h1>管理</h1><span class="editor-spacer"></span>' +
    '<button id="btnNewPost" class="action-btn action-primary" type="button">新建文章</button>' +
    '<button id="btnAdminRedeploy" class="action-btn" type="button">重新部署</button></div>' +

    '<section class="card admin-card"><h2>分类</h2>' +
    '<div class="admin-row cat-head">' +
    '<span class="grow">分类名 <span class="info-tip" tabindex="0" data-tip="前台显示的分类名称，如 LangGraph，可随时改">ⓘ</span></span>' +
    '<span style="width:130px">slug <span class="info-tip" tabindex="0" data-tip="分类的唯一标识，用在网址里（#/category/langgraph）和文章归属上；只能小写字母、数字、-、_，建好后不要改，改了文章会找不到分类">ⓘ</span></span>' +
    '<span class="grow">简介 <span class="info-tip" tabindex="0" data-tip="分类页和首页卡片上显示的一句话介绍，可空">ⓘ</span></span>' +
    '<span style="width:70px">排序 <span class="info-tip" tabindex="0" data-tip="数字越小越靠前，决定侧边栏和首页分类的排列顺序">ⓘ</span></span>' +
    '<span>篇数 <span class="info-tip" tabindex="0" data-tip="该分类下已发布文章数，自动统计，不用填；有文章的分类不能删除">ⓘ</span></span>' +
    '<span style="width:52px"></span></div><div id="catRows">' +
    categories.map((c, i) =>
      '<div class="admin-row" data-i="' + i + '">' +
      '<input class="c-name grow" value="' + escapeHtml(c.name) + '" placeholder="分类名">' +
      '<input class="c-slug" value="' + escapeHtml(c.slug) + '" placeholder="slug" style="width:130px">' +
      '<input class="c-desc grow" value="' + escapeHtml(c.desc || '') + '" placeholder="简介">' +
      '<input class="c-order" type="number" value="' + c.order + '" style="width:70px" title="排序">' +
      '<span class="badge">' + c.count + ' 篇</span>' +
      '<button class="action-btn btn-small btn-danger c-del" type="button">删除</button></div>').join('') +
    '</div><div class="admin-row"><button id="btnAddCat" class="action-btn btn-small" type="button">+ 新建分类</button>' +
    '<span class="editor-spacer"></span><span id="catStatus" class="editor-status"></span>' +
    '<button id="btnSaveCats" class="action-btn btn-small action-primary" type="button">保存分类并部署</button></div></section>' +

    '<section class="card admin-card"><h2>文章（共 ' + posts.length + ' 篇，含草稿）</h2>' +
    '<div class="admin-filters"><select id="fltCat"><option value="">全部分类</option>' +
    categories.map((c) => '<option value="' + c.slug + '"' + (f.category === c.slug ? ' selected' : '') + '>' +
      escapeHtml(c.name) + '</option>').join('') + '</select>' +
    '<select id="fltStatus"><option value="">全部状态</option>' +
    '<option value="published"' + (f.status === 'published' ? ' selected' : '') + '>已发布</option>' +
    '<option value="draft"' + (f.status === 'draft' ? ' selected' : '') + '>草稿</option></select>' +
    '<input id="fltTitle" type="search" placeholder="按标题过滤…" aria-label="按标题过滤文章" value="' +
    escapeHtml(f.title || '') + '">' +
    '<span id="postStatus" class="editor-status"></span></div><div id="postRows"></div></section>';

  $('btnNewPost').addEventListener('click', () => openEditorNew());
  $('btnAdminRedeploy').addEventListener('click', redeploy);
  $('fltCat').addEventListener('change', (e) => { state.adminFilter.category = e.target.value; renderAdmin(); });
  $('fltStatus').addEventListener('change', (e) => { state.adminFilter.status = e.target.value; renderAdmin(); });
  $('fltTitle').addEventListener('input', (e) => {
    f.title = e.target.value.trim().toLowerCase();
    applyAdminFilter();
  });

  $('btnAddCat').addEventListener('click', () => {
    const row = document.createElement('div');
    row.className = 'admin-row';
    row.innerHTML = '<input class="c-name grow" placeholder="分类名">' +
      '<input class="c-slug" placeholder="slug（a-z0-9-_）" style="width:130px">' +
      '<input class="c-desc grow" placeholder="简介">' +
      '<input class="c-order" type="number" value="99" style="width:70px">' +
      '<span class="badge">0 篇</span>' +
      '<button class="action-btn btn-small btn-danger c-del" type="button">删除</button>';
    $('catRows').appendChild(row);
    bindCatDelete(row);
  });
  function bindCatDelete(row) {
    row.querySelector('.c-del').addEventListener('click', () => {
      const slug = row.querySelector('.c-slug').value.trim();
      const n = state.index.posts.filter((p) => p.category === slug).length;
      if (n > 0) { toast('该分类下还有 ' + n + ' 篇文章，先移动或删除文章再删分类'); return; }
      row.remove();
    });
  }
  els.view.querySelectorAll('#catRows .admin-row').forEach(bindCatDelete);

  $('btnSaveCats').addEventListener('click', async () => {
    const cats = [...els.view.querySelectorAll('#catRows .admin-row')].map((row) => ({
      name: row.querySelector('.c-name').value.trim(),
      slug: row.querySelector('.c-slug').value.trim(),
      desc: row.querySelector('.c-desc').value.trim(),
      order: parseInt(row.querySelector('.c-order').value, 10) || 99,
    }));
    if (cats.some((c) => !c.name || !/^[a-z0-9][a-z0-9-_]*$/.test(c.slug))) {
      toast('分类名不能为空，slug 只能用小写字母/数字/-/_'); return;
    }
    const done = setBusy($('btnSaveCats'), '部署中…');
    $('catStatus').textContent = '正在提交…';
    const data = await adminCall('save_categories', { categories: cats });
    if (!data) { $('catStatus').textContent = ''; done(); return; }
    $('catStatus').textContent = '已提交，部署中…';
    const ok = await pollIndex((idx) =>
      idx.categories.length === cats.length &&
      cats.every((c) => idx.categories.some((x) => x.slug === c.slug && x.name === c.name)));
    toast(ok ? '分类已上线' : '已提交，稍后刷新查看');
    done();
    if (ok) renderAdmin();
  });

  function bindPostRows() {
  els.view.querySelectorAll('#postRows .admin-row').forEach((row) => {
    const category = row.dataset.cat, slug = row.dataset.slug;
    row.querySelector('.p-edit').addEventListener('click', async (e) => {
      const done = setBusy(e.currentTarget, '加载中…');
      const data = await adminCall('get_post', { category, slug });
      done();
      if (data) openEditor(data.post, { category, slug });
    });
    row.querySelector('.p-toggle').addEventListener('click', async (e) => {
      const done = setBusy(e.currentTarget, '部署中…');
      const data = await adminCall('get_post', { category, slug });
      if (!data) { done(); return; }
      const post = data.post;
      post.status = post.status === 'draft' ? 'published' : 'draft';
      $('postStatus').textContent = '正在提交…';
      const saved = await adminCall('save_post', { post, original: { category, slug } });
      if (!saved) { $('postStatus').textContent = ''; done(); return; }
      $('postStatus').textContent = '已提交，部署中…';
      const ok = await pollIndex((idx) => {
        const p = idx.posts.find((x) => x.category === category && x.slug === slug);
        return p && p.status === post.status;
      });
      toast(ok ? '状态已更新并上线' : '已提交，稍后刷新查看');
      done();
      if (ok) renderAdmin();
    });
    row.querySelector('.p-del').addEventListener('click', async (e) => {
      if (!confirm('确定删除这篇文章？删除后自动部署下线（仓库历史里可恢复）。')) return;
      const done = setBusy(e.currentTarget, '删除中…');
      $('postStatus').textContent = '正在删除…';
      const data = await adminCall('delete_post', { category, slug });
      if (!data) { $('postStatus').textContent = ''; done(); return; }
      $('postStatus').textContent = '已删除，部署中…';
      const ok = await pollIndex((idx) =>
        !idx.posts.some((x) => x.category === category && x.slug === slug));
      toast(ok ? '文章已删除并下线' : '已提交，稍后刷新查看');
      done();
      if (ok) renderAdmin();
    });
  });
  }
  const adminRowHtml = (p) =>
    '<div class="admin-row" data-cat="' + p.category + '" data-slug="' + p.slug + '">' +
    '<span class="admin-post-title">' + escapeHtml(p.title) + '</span>' +
    '<span class="badge">' + escapeHtml((categoryOf(p.category) || {}).name || p.category) + '</span>' +
    '<span class="badge' + (p.status === 'draft' ? ' draft' : '') + '">' +
    (p.status === 'draft' ? '草稿' : '已发布') + '</span>' +
    '<button class="action-btn btn-small p-edit" type="button">编辑</button>' +
    '<button class="action-btn btn-small p-toggle" type="button">' +
    (p.status === 'draft' ? '发布' : '转草稿') + '</button>' +
    '<button class="action-btn btn-small btn-danger p-del" type="button">删除</button></div>';
  const adminPager = mountPagedList('postRows',
    (pagePosts) => pagePosts.length
      ? pagePosts.map(adminRowHtml).join('')
      : '<p class="loading" style="padding:12px">暂无文章</p>',
    bindPostRows);
  function applyAdminFilter() {
    const list = filteredPosts();
    $('postStatus').textContent = f.title ? '匹配 ' + list.length + ' 篇' : '';
    adminPager.setItems(list);
  }
  applyAdminFilter();
}

/* ---------------- 文章编辑器（全屏弹窗） ---------------- */
function fillCategoryOptions(selected) {
  editorEls.fCategory.innerHTML = state.index.categories.map((c) =>
    '<option value="' + c.slug + '"' + (c.slug === selected ? ' selected' : '') + '>' +
    escapeHtml(c.name) + '</option>').join('');
}
function nextOrderFor(category, exclude) {
  return Math.max(0, ...state.index.posts
    .filter((p) => p.category === category &&
      !(exclude && p.category === exclude.category && p.slug === exclude.slug))
    .map((p) => p.order || 0)) + 1;
}
function openEditor(post, original) {
  state.editing = { original: original || null, orderTouched: false };
  fillCategoryOptions(post.category);
  editorEls.title.textContent = post.title || '新建文章';
  editorEls.fTitle.value = post.title || '';
  editorEls.fSlug.value = post.slug || '';
  editorEls.fTags.value = (post.tags || []).join(', ');
  editorEls.fDate.value = post.date || new Date().toISOString().slice(0, 10);
  editorEls.fStatus.value = post.status || 'published';
  editorEls.fOrder.value = post.order != null ? post.order : 9999;
  editorEls.text.value = post.content || '';
  editorEls.status.textContent = '';
  editorEls.modal.hidden = false;
  document.body.style.overflow = 'hidden';
  refreshPreview();
  editorEls.text.focus();
}
function openEditorNew() {
  const now = new Date();
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, '') + '-' +
    now.toTimeString().slice(0, 8).replace(/:/g, '');
  const firstCat = state.index.categories[0];
  openEditor({ category: firstCat ? firstCat.slug : '', slug: 'post-' + stamp,
    title: '', tags: [], date: now.toISOString().slice(0, 10),
    status: 'draft', order: firstCat ? nextOrderFor(firstCat.slug) : 1, content: '' }, null);
}
async function openEditorFor(post) {
  const data = await adminCall('get_post', { category: post.category, slug: post.slug });
  if (data) openEditor(data.post, { category: post.category, slug: post.slug });
}
function closeEditor() {
  editorEls.modal.hidden = true;
  document.body.style.overflow = '';
  state.editing = null;
}
$('btnEditorCancel').addEventListener('click', closeEditor);
$('btnEditorClose').addEventListener('click', closeEditor);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !editorEls.modal.hidden && editorEls.pwModal.hidden) closeEditor();
});
editorEls.fOrder.addEventListener('input', () => {
  if (state.editing) state.editing.orderTouched = true;
});
editorEls.fCategory.addEventListener('change', () => {
  // 未手动改过排序时，切换分类自动更新为新分类的末尾序号
  if (state.editing && !state.editing.orderTouched) {
    editorEls.fOrder.value = nextOrderFor(editorEls.fCategory.value, state.editing.original);
  }
});
editorEls.fTitle.addEventListener('input', () => {
  editorEls.title.textContent = editorEls.fTitle.value || '新建文章';
});

function refreshPreview() {
  let html = renderMarkdownPreview(editorEls.text.value) || '<p class="loading">（空）</p>';
  for (const [url, dataUrl] of Object.entries(state.uploadedPreviews)) {
    html = html.split('src="' + url + '"').join('src="' + dataUrl + '"');
  }
  editorEls.preview.innerHTML = html;
  enhanceCodeBlocks(editorEls.preview, { expanded: true });
}
editorEls.text.addEventListener('input', () => {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(refreshPreview, 200);
});

/* ---------------- Markdown 格式工具栏 ---------------- */
function mdReplace(start, end, text, selStart, selEnd) {
  const ta = editorEls.text;
  ta.focus();
  ta.setSelectionRange(start, end);
  // execCommand 保留撤销栈；不可用时退回 setRangeText
  if (!document.execCommand('insertText', false, text)) {
    ta.setRangeText(text, start, end, 'end');
  }
  ta.setSelectionRange(selStart, selEnd);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}
function mdWrap(before, after, placeholder) {
  const ta = editorEls.text;
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const sel = value.slice(s, e) || placeholder;
  mdReplace(s, e, before + sel + after, s + before.length, s + before.length + sel.length);
}
/* 行首类：对选中覆盖的每一行加/去前缀。prefix(i) 返回第 i 行前缀；stripRe 匹配已有前缀 */
function mdLinePrefix(prefix, stripRe, placeholder, noToggle) {
  const ta = editorEls.text;
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const lineStart = value.lastIndexOf('\n', s - 1) + 1;
  let lineEnd = value.indexOf('\n', e);
  if (lineEnd === -1) lineEnd = value.length;
  // 选区正好结束在行首时不处理最后一行
  if (e > s && value[e - 1] === '\n') lineEnd = e - 1;
  const block = value.slice(lineStart, lineEnd);
  if (!block) {
    const p = prefix(0);
    mdReplace(lineStart, lineEnd, p + placeholder,
      lineStart + p.length, lineStart + p.length + placeholder.length);
    return;
  }
  const lines = block.split('\n');
  const allPrefixed = !noToggle && stripRe && lines.every((l) => !l.trim() || stripRe.test(l));
  const out = lines.map((l, i) => {
    if (!l.trim() && lines.length > 1) return l;
    const bare = stripRe ? l.replace(stripRe, '') : l;
    return allPrefixed ? bare : prefix(i) + bare;
  }).join('\n');
  mdReplace(lineStart, lineEnd, out, lineStart, lineStart + out.length);
}
function mdInsertBlock(text, selOffset, selLength) {
  const ta = editorEls.text;
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const before = s > 0 && value[s - 1] !== '\n' ? '\n\n' : (s > 1 && value[s - 2] !== '\n' ? '\n' : '');
  const after = e < value.length && value[e] !== '\n' ? '\n\n' : (e + 1 < value.length && value[e + 1] !== '\n' ? '\n' : '');
  mdReplace(s, e, before + text + after,
    s + before.length + selOffset, s + before.length + selOffset + selLength);
}
const MD_ACTIONS = {
  bold: () => mdWrap('**', '**', '加粗文字'),
  italic: () => mdWrap('*', '*', '斜体文字'),
  underline: () => mdWrap('<u>', '</u>', '下划线文字'),
  strike: () => mdWrap('~~', '~~', '删除线文字'),
  sup: () => mdWrap('<sup>', '</sup>', '上标'),
  sub: () => mdWrap('<sub>', '</sub>', '下标'),
  code: () => mdWrap('`', '`', 'code'),
  quote: () => mdLinePrefix(() => '> ', /^>\s?/, '引用文字'),
  ul: () => mdLinePrefix(() => '- ', /^[-*+]\s+/, '列表项'),
  ol: () => mdLinePrefix((i) => (i + 1) + '. ', /^\d{1,3}[.)]\s+/, '列表项'),
  task: () => mdLinePrefix(() => '- [ ] ', /^[-*+]\s+\[[ xX]\]\s+/, '待办事项'),
  codeblock: () => {
    const ta = editorEls.text;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd) || '代码';
    mdInsertBlock('```\n' + sel + '\n```', 4, sel.length);
  },
  link: () => {
    const ta = editorEls.text;
    const { selectionStart: s, selectionEnd: e, value } = ta;
    const sel = value.slice(s, e);
    if (sel) mdReplace(s, e, '[' + sel + '](https://)', s + sel.length + 3, s + sel.length + 11);
    else mdReplace(s, e, '[链接文字](https://)', s + 1, s + 5);
  },
  image: () => $('imageFile').click(),
  table: () => mdInsertBlock(
    '| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n| 内容 | 内容 | 内容 |', 2, 2),
  hr: () => mdInsertBlock('---', 3, 0),
};
document.querySelectorAll('.md-toolbar [data-md]').forEach((btn) => {
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // 不抢 textarea 选区
  btn.addEventListener('click', () => {
    if (btn.dataset.md === 'heading') {
      const menu = document.querySelector('.md-heading-menu');
      const r = btn.getBoundingClientRect();
      menu.style.position = 'fixed';
      menu.style.left = r.left + 'px';
      menu.style.top = (r.bottom + 6) + 'px';
      menu.hidden = !menu.hidden;
      return;
    }
    if (btn.dataset.md === 'color' || btn.dataset.md === 'bgcolor') {
      toggleColorPanel(btn);
      return;
    }
    MD_ACTIONS[btn.dataset.md]();
  });
});
document.querySelectorAll('.md-heading-menu [data-heading]').forEach((btn) => {
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', () => {
    document.querySelector('.md-heading-menu').hidden = true;
    const level = +btn.dataset.heading;
    mdLinePrefix(() => '#'.repeat(level) + ' ', /^#{1,6}\s+/, '标题', true);
  });
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('.md-heading-wrap')) {
    const menu = document.querySelector('.md-heading-menu');
    if (menu) menu.hidden = true;
  }
  if (!e.target.closest('.md-color-wrap')) hideColorPanels();
});

/* 字体颜色 / 背景色：预设色板 + 自定义 + 清除，包裹为颜色 span */
const MD_COLORS = ['#e03131', '#f08c00', '#e6b800', '#2f9e44', '#0ca678', '#1098ad',
  '#1971c2', '#6741d9', '#c2255c', '#868e96', '#343a40', '#ffffff'];
let mdSavedSel = null; // 打开面板时保存编辑区选区（自定义取色会转移焦点）
function hideColorPanels() {
  document.querySelectorAll('.md-color-panel').forEach((p) => { p.hidden = true; });
}
function toggleColorPanel(btn) {
  const kind = btn.dataset.md; // color | bgcolor
  const panel = document.querySelector('.md-color-panel[data-panel="' + kind + '"]');
  const willOpen = panel.hidden;
  hideColorPanels();
  if (!willOpen) return;
  const ta = editorEls.text;
  mdSavedSel = { s: ta.selectionStart, e: ta.selectionEnd };
  const r = btn.getBoundingClientRect();
  panel.style.position = 'fixed';
  panel.style.left = Math.max(8, Math.min(r.left, innerWidth - 184)) + 'px';
  panel.style.top = (r.bottom + 6) + 'px';
  panel.hidden = false;
}
function applyMdColor(kind, hex) {
  const ta = editorEls.text;
  const prop = kind === 'color' ? 'color' : 'background-color';
  const { s, e } = mdSavedSel || { s: ta.selectionStart, e: ta.selectionEnd };
  const value = ta.value;
  const sel = value.slice(s, e);
  hideColorPanels();
  if (!hex) {
    // 清除：去掉选区内的颜色 span 标签；选区正好被 span 包裹时连外层一起去
    const openRe = new RegExp('<span style="' + prop + ':#[0-9a-fA-F]{3,6}">$');
    const before = value.slice(0, s), after = value.slice(e);
    const open = before.match(openRe);
    if (open && after.startsWith('</span>')) {
      mdReplace(s - open[0].length, e + 7, sel, s - open[0].length, s - open[0].length + sel.length);
    } else {
      const stripped = sel
        .replace(new RegExp('<span style="' + prop + ':#[0-9a-fA-F]{3,6}">', 'g'), '')
        .replace(/<\/span>/g, '');
      mdReplace(s, e, stripped, s, s + stripped.length);
    }
    return;
  }
  const open = '<span style="' + prop + ':' + hex + '">';
  // 选区本身已是同类颜色 span：只换颜色不嵌套
  const inner = sel.match(new RegExp('^<span style="' + prop + ':#[0-9a-fA-F]{3,6}">([\\s\\S]*)</span>$'));
  if (inner) {
    mdReplace(s, e, open + inner[1] + '</span>', s + open.length, s + open.length + inner[1].length);
    return;
  }
  const text = sel || (kind === 'color' ? '彩色文字' : '高亮文字');
  mdReplace(s, e, open + text + '</span>', s + open.length, s + open.length + text.length);
}
document.querySelectorAll('.md-color-panel').forEach((panel) => {
  const kind = panel.dataset.panel;
  panel.innerHTML =
    '<span class="md-swatches">' + MD_COLORS.map((c) =>
      '<button type="button" class="md-swatch" data-color="' + c +
      '" title="' + c + '" style="background:' + c + '"></button>').join('') + '</span>' +
    '<label class="md-color-custom"><input type="color" value="#e03131">自定义</label>' +
    '<button type="button" class="md-color-clear">清除' +
    (kind === 'color' ? '字体颜色' : '背景色') + '</button>';
  panel.querySelectorAll('.md-swatch').forEach((sw) => {
    sw.addEventListener('mousedown', (ev) => ev.preventDefault());
    sw.addEventListener('click', () => applyMdColor(kind, sw.dataset.color));
  });
  const picker = panel.querySelector('input[type="color"]');
  picker.addEventListener('change', () => applyMdColor(kind, picker.value));
  const clear = panel.querySelector('.md-color-clear');
  clear.addEventListener('mousedown', (ev) => ev.preventDefault());
  clear.addEventListener('click', () => applyMdColor(kind, null));
});


$('btnEditorSave').addEventListener('click', async () => {
  const post = {
    title: editorEls.fTitle.value.trim(),
    category: editorEls.fCategory.value,
    slug: editorEls.fSlug.value.trim(),
    tags: editorEls.fTags.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
    date: editorEls.fDate.value,
    status: editorEls.fStatus.value,
    order: parseInt(editorEls.fOrder.value, 10) || 9999,
    content: editorEls.text.value,
  };
  if (!post.title) { toast('标题不能为空'); return; }
  if (!/^[a-z0-9][a-z0-9-_]*$/.test(post.slug)) { toast('slug 只能用小写字母/数字/-/_'); return; }
  const btn = $('btnEditorSave');
  const done = setBusy(btn, '部署中…');
  editorEls.status.textContent = '正在提交…';
  try {
    const data = await adminCall('save_post',
      { post, original: state.editing ? state.editing.original : null });
    if (!data) { editorEls.status.textContent = '保存失败（见提示）'; return; }
    editorEls.status.textContent = '已提交，部署中…（约 30–60 秒）';
    const ok = await pollIndex((idx) => {
      const p = idx.posts.find((x) => x.category === post.category && x.slug === post.slug);
      return p && p.title === post.title && p.status === post.status;
    });
    if (ok) {
      toast('已保存并上线');
      closeEditor();
      if (state.route && state.route.name === 'admin') renderAdmin();
      else location.hash = '#/post/' + post.category + '/' + post.slug;
      if (state.route && state.route.name === 'post') route();
    } else {
      editorEls.status.textContent = '已提交，但未确认上线，请稍后刷新查看';
    }
  } finally { done(); }
});

/* ---------------- 图片上传（压缩 -> base64 -> api 存仓库） ---------------- */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, 1600 / img.naturalWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('压缩失败')), type, 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
    img.src = url;
  });
}
async function uploadImageFile(file) {
  if (!file || !file.type.startsWith('image/')) { toast('只支持图片文件'); return; }
  editorEls.status.textContent = '图片压缩上传中…';
  try {
    const blob = file.type === 'image/gif' ? file : await compressImage(file);
    if (blob.size > 3 * 1024 * 1024) { toast('图片过大（上限 3MB）'); editorEls.status.textContent = ''; return; }
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result); r.onerror = reject;
      r.readAsDataURL(blob);
    });
    const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/gif' ? 'gif' : 'jpg';
    const data = await adminCall('upload_image', {
      filename: 'image.' + ext, dataBase64: String(dataUrl).split(',')[1],
    });
    if (!data) { editorEls.status.textContent = '图片上传失败'; return; }
    state.uploadedPreviews[data.url] = dataUrl;
    const ta = editorEls.text;
    const insert = '\n![](' + data.url + ')\n';
    ta.setRangeText(insert, ta.selectionStart, ta.selectionEnd, 'end');
    editorEls.status.textContent = '图片已上传（随保存一起部署上线）';
    refreshPreview();
    ta.focus();
  } catch (err) {
    toast('图片处理失败：' + err.message);
    editorEls.status.textContent = '';
  }
}
$('btnUploadImage').addEventListener('click', () => $('imageFile').click());
$('imageFile').addEventListener('change', (e) => {
  if (e.target.files[0]) uploadImageFile(e.target.files[0]);
  e.target.value = '';
});
editorEls.text.addEventListener('paste', (e) => {
  const file = [...(e.clipboardData || {}).files || []].find((f) => f.type.startsWith('image/'));
  if (file) { e.preventDefault(); uploadImageFile(file); }
});
editorEls.text.addEventListener('dragover', (e) => e.preventDefault());
editorEls.text.addEventListener('drop', (e) => {
  const file = [...(e.dataTransfer || {}).files || []].find((f) => f.type.startsWith('image/'));
  if (file) { e.preventDefault(); uploadImageFile(file); }
});

/* ---------------- 启动 ---------------- */
(async () => {
  try {
    state.index = await fetchJson('data/index.json');
    loadTabs();
    els.searchResults.innerHTML = '<div class="search-empty">输入关键词搜索标题与正文</div>';
    setPanel(state.panel, { keepClosed: true });
    route();
  } catch (err) {
    els.view.innerHTML = '<p class="load-error">数据加载失败（' + escapeHtml(err.message) +
      '）。请通过 http(s) 打开本站。</p>';
  }
})();
