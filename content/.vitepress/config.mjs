import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { defineConfig } from 'vitepress'
import { getThemeConfig } from '@sugarat/theme/node'
import { socialLinks } from './social-icons.mjs'
import { REDIRECTS as LEGACY_REDIRECTS } from './legacy-redirects.mjs'
import { CONTENT_MAP } from './content-map.mjs'

// ============================================================
// 站点基础信息（沿用旧站）
// 当前生产目标是 Cloudflare Pages 自定义域名（见 MIGRATION.md），默认值按它写死，
// 这样不配环境变量也能得到正确的 canonical / og:url / sitemap / RSS 地址；
// 换域名时用环境变量覆盖即可（GitHub Pages 用法同理）：
//   CF_SITE_URL=https://ice-a.github.io/less_is_more_cn
//   CF_SITE_BASE=/less_is_more_cn/
// origin 由 SITE_URL 推导；content-map.mjs 里存的路径前缀固定为 /less_is_more_cn，
// 下面 writeRedirectPages() 会按当前 base 归一化。
const SITE_URL = process.env.CF_SITE_URL || 'https://020417.xyz'
const SITE_BASE = process.env.CF_SITE_BASE || '/'
const SITE_ORIGIN = new URL(SITE_URL).origin
/** content-map.mjs / README.md 映射表里写死的旧前缀 */
const OLD_PREFIX = '/less_is_more_cn'
const YEAR = new Date().getFullYear()
/** Google AdSense 发布者账号（仅生产环境使用） */
const ADSENSE_CLIENT = 'ca-pub-8097273255284826'

// ============================================================
// @sugarat/theme 全局配置
// 说明：主题自带的插件（pagefind 搜索 / RSS / back2top / image-preview /
// mermaid / tabs / timeline / group-icons）都通过这里开关，
// 不需要再往 vite.plugins 里手动注册。
// ============================================================
const blogTheme = getThemeConfig({
  // 全局作者名，文章 frontmatter 没写 author 时用它兜底
  author: '爱喝水的木子',

  // 博客首页
  home: {
    name: '爱喝水的木子',
    motto: '存在即合理',
    // 首页轮播的一句话
    inspiring: [
      '存在即合理',
      'Less is more.',
      '记下来，才算真的懂了',
      '慢慢来，比较快',
    ],
    inspiringTimeout: 4000,
    pageSize: 10,
    // 用 GitHub 账号头像作为站点 logo（已下载到 content/public/avatar.png，
    // 本地加载更快，也不再依赖 GitHub 图床的缓存策略）
    logo: `${SITE_BASE}avatar.png`,
  },

  // 首页按标签聚合的入口
  homeTags: true,

  // 顶部公告弹窗：暂时移除。需要时取消下面注释即可恢复
  // （duration：-1 只显示一次；>=0 每次都显示后自动消失；<0 不自动消失）
  // popover: {
  //   title: '公告',
  //   body: [
  //     { type: 'text', content: '本站已用 **@sugarat/theme** 重建，旧地址会自动跳转到新页面。' },
  //   ],
  //   duration: -1,
  //   reopen: true,
  // },

  // giscus 评论（基于 GitHub Discussions）
  comment: {
    type: 'giscus',
    options: {
      repo: 'ice-a/blog-comments',
      repoId: 'R_kgDOV8Ylqg',
      category: 'Announcements',
      categoryId: 'DIC_kwDOV8Ylqs4DL_hO',
      mapping: 'pathname',
      strict: '0',
      reactionsEnabled: '1',
      emitMetadata: '0',
      inputPosition: 'bottom',
      theme: 'preferred_color_scheme',
      lang: 'zh-CN',
    },
  },

  // 右侧「推荐文章」栏
  hotArticle: {
    title: '热门文章',
    pageSize: 8,
    nextText: '换一批',
    empty: '暂无推荐',
  },

  // 页脚：移除主题版本信息；版权行恒显示，备案行按构建目标区分——
  // 只有显式设 SHOW_ICP=1 的构建（lideshan.top / Vercel）才显示备案号，
  // Cloudflare Pages（020417.xyz）构建不设它，页脚不带备案信息。
  // 备案号与链接也走环境变量（ICP_NAME / ICP_LINK），换备案或换域名不用改代码。
  footer: {
    version: false,
    copyright: 'Copyright © 2023-present 爱喝水的木子',
    ...(process.env.SHOW_ICP && process.env.ICP_NAME
      ? {
          icpRecord: {
            name: process.env.ICP_NAME,
            link: process.env.ICP_LINK || 'https://beian.miit.gov.cn/',
          },
        }
      : {}),
  },

  // pagefind 本地搜索（旧站的文案与分词行为照搬）
  search: {
    btnPlaceholder: '搜索',
    placeholder: '搜索文档',
    emptyText: '空空如也',
    heading: '共: {{searchResult}} 条结果',
    excludeSelector: ['img', 'a.header-anchor'],
    forceLanguage: 'zh-cn',
  },

  // RSS：baseUrl 只给域名根（插件会再拼 site.base），随部署域名自动切换
  RSS: {
    title: 'WIKI',
    baseUrl: SITE_ORIGIN,
    link: SITE_URL,
    description: '存在即合理',
    copyright: `版权所有 © 2024-${YEAR} 爱喝水的木子[rxht]`,
    // 导航页 / 关于页 / 分类落地页不进 RSS
    filter: ({ frontmatter }) => frontmatter.layout !== 'home' && !frontmatter.hidden,
  },

  // 右侧「推荐文章」栏沿用主题默认配置（recommend 不写即开启）
})

// ============================================================
// 旧路径跳转页生成
// content/README.md 里有完整的「旧 docs 路径 -> 新 content 路径」映射表，
// 构建时读取它，为每个旧地址生成一个 meta refresh + canonical 跳转页。
// ============================================================
function writeRedirectPages(outDir) {
  const basePrefix = SITE_BASE.replace(/\/?$/, '/')
  let count = 0

  const write = (fromPath, targetUrl) => {
    // 目标地址：CONTENT_MAP / README 映射表里固定带 /less_is_more_cn 前缀，
    // 旧 REDIRECTS 表里不带前缀。统一归一化到当前部署 base。
    let target
    if (targetUrl.startsWith(OLD_PREFIX)) {
      const rel = targetUrl.slice(OLD_PREFIX.length).replace(/^\//, '')
      // base 为 / 时目标从域名根开始；否则拼到子路径下
      const root = SITE_BASE === '/' ? '/' : basePrefix
      target = root + rel
    } else {
      target = encodeURI(basePrefix + targetUrl.replace(/^\//, ''))
    }
    // 目标统一成无扩展名路径（CF Pages 对 .html 会 308，直接写无扩展名可少一跳）
    target = target
      .replace(/\.html$/, '')
      .replace(/\/index$/, '/')
    // 跳转页文件名统一成 .html；目录型地址写 index.html
    let outName = fromPath
    if (outName.endsWith('/')) outName += 'index.html'
    else outName = outName.replace(/\.md$/, '.html')
    // 首页由 VitePress 正常产出，不要覆盖
    if (outName === '/index.html') return
    // 自指保护：目标就是本页自己时（如 about.md -> /about），本页是真实页面，不能写成存根
    const selfPath = encodeURI(outName.replace(/\.html$/, '').replace(/\/index$/, '/'))
    if (target === selfPath || target === selfPath.replace(/\/$/, '') || target === selfPath + '/') return
    const file = resolve(outDir, `.${outName}`)
    if (!file.startsWith(resolve(outDir))) return
    const dir = dirname(file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(
      file,
      `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>页面已移动</title>
    <meta http-equiv="refresh" content="0; url=${target}" />
    <link rel="canonical" href="${SITE_ORIGIN}${target}" />
    <meta name="robots" content="noindex, follow" />
  </head>
  <body>
    <p>这个页面已经移动到 <a href="${target}">${target}</a>。</p>
    <script>location.replace(${JSON.stringify(target)})</script>
  </body>
</html>
`,
      'utf8'
    )
    count++
  }

  // 1) 旧配置里的 REDIRECTS：目标如果已被重新组织，改指向新地址
  for (const [from, legacyTo] of Object.entries(LEGACY_REDIRECTS)) {
    const hit =
      CONTENT_MAP[legacyTo] ||
      CONTENT_MAP[legacyTo.replace(/\.html$/, '.md')] ||
      CONTENT_MAP[legacyTo.replace(/\/?$/, '/index.md')]
    write(from, hit || legacyTo)
  }

  // 2) 内容提取产生的旧 -> 新映射
  for (const [from, to] of Object.entries(CONTENT_MAP)) {
    write(from, to)
  }

  return count
}

export default defineConfig({
  extends: blogTheme,

  // ---------- VitePress 站点配置 ----------
  base: SITE_BASE,
  lang: 'zh-CN',
  title: '爱喝水的木子',
  description: '存在即合理',
  // 无扩展名 URL：Cloudflare Pages 会把 /xxx.html 308 到 /xxx，
  // canonical / sitemap / 跳转页必须与线上一致使用无扩展名地址，
  // 否则爬虫会在 .html 与无扩展名之间来回打转（GSC 重定向错误/重复网页）。
  cleanUrls: true,
  ignoreDeadLinks: true,
  // README.md 是迁移说明，不作为页面输出
  srcExclude: ['**/README.md'],

  // 不做「全页面预加载」：VitePress 默认会把所有路由的 JS/CSS chunk 以
  // modulepreload 塞进每个页面，88 篇文章会让首屏多出几十个请求，
  // 明显拖慢移动端（Lighthouse 的 unused-javascript / TBT）。
  // 关闭后只在真正跳转时按需加载目标页。
  shouldPreload: () => false,

  lastUpdated: true,

  // 可选：隐藏首页底部的「博客信息」整块（统计 + 置顶文章 + 友链 + 标签）
  // css: '.blog-info-wrapper{display:none!important}',

  markdown: {
    lineNumbers: true,
    math: true,
    image: { lazyLoading: true },
  },

  sitemap: {
    hostname: SITE_URL,
    transformItems(items) {
      return items.map((item) => ({
        ...item,
        url:
          SITE_URL.replace(/\/$/, '') +
          '/' +
          encodeURI(item.url.replace(/^\//, '').replace(/\.html$/, '').replace(/\/index$/, '')),
      }))
    },
  },

  // 生产环境注入统计脚本；开发环境不加载
  head: [
    ['meta', { name: 'robots', content: 'index, follow, max-image-preview:large' }],
    // 第三方域名提前建连，减少首屏请求的 DNS/TLS 往返（Lighthouse「预连接」项）
    ['link', { rel: 'preconnect', href: 'https://www.clarity.ms', crossorigin: '' }],
    ['link', { rel: 'preconnect', href: 'https://www.googletagmanager.com', crossorigin: '' }],
    ['link', { rel: 'preconnect', href: 'https://pagead2.googlesyndication.com', crossorigin: '' }],
    ['link', { rel: 'dns-prefetch', href: 'https://securepubads.g.doubleclick.net' }],
    ...(process.env.NODE_ENV === 'production'
      ? [
          // Microsoft Clarity（zjk1n98mr2）
          [
            'script',
            {},
            `(function(c,l,a,r,i,t,y){
    c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
    t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
    y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
})(window, document, "clarity", "script", "zjk1n98mr2");`,
          ],
          // 百度搜索资源平台站点验证
          ['meta', { name: 'baidu-site-verification', content: 'codeva-3TbUdoBDVj' }],
          // Google AdSense（发布者账号关联 + 加载器，async 不阻塞解析）
          ['meta', { name: 'google-adsense-account', content: ADSENSE_CLIENT }],
          [
            'script',
            {
              async: '',
              crossorigin: 'anonymous',
              src: `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`,
            },
          ],
        ]
      : []),
  ],

  // 统一注入 canonical / og / twitter
  transformHead(ctx) {
    const siteUrl = (ctx.siteConfig.sitemap && ctx.siteConfig.sitemap.hostname) || SITE_URL
    const page = ctx.page || ''
    // 无扩展名对外路径（与 CF Pages 308 后的真实 URL 一致）
    const path = page === 'index.md' ? '/' : '/' + page.replace(/\.md$/, '').replace(/\/index$/, '/')
    const url = siteUrl.replace(/\/$/, '') + encodeURI(path)
    const title = ctx.pageData && ctx.pageData.title ? `${ctx.pageData.title} | ${ctx.siteData.title}` : ctx.siteData.title
    const description =
      (ctx.pageData && (ctx.pageData.description || (ctx.pageData.frontmatter && ctx.pageData.frontmatter.description))) ||
      ctx.siteData.description ||
      ''
    const isHome = page === 'index.md'
    const items = [
      ['link', { rel: 'canonical', href: url }],
      ['meta', { property: 'og:type', content: isHome ? 'website' : 'article' }],
      ['meta', { property: 'og:site_name', content: ctx.siteData.title }],
      ['meta', { property: 'og:locale', content: 'zh_CN' }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: description }],
      ['meta', { property: 'og:url', content: url }],
      // og:image / twitter:image：全站统一一张封面图（社交分享与目录站收录展示）
      ['meta', { property: 'og:image', content: `${SITE_ORIGIN}${SITE_BASE}og-cover.png` }],
      ['meta', { property: 'og:image:width', content: '1200' }],
      ['meta', { property: 'og:image:height', content: '630' }],
      ['meta', { property: 'og:image:alt', content: title }],
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
      ['meta', { name: 'twitter:image', content: `${SITE_ORIGIN}${SITE_BASE}og-cover.png` }],
      ['meta', { name: 'twitter:title', content: title }],
      ['meta', { name: 'twitter:description', content: description }],
    ]
    // 文章页补 JSON-LD（结构化数据，利于搜索引擎展示）
    if (!isHome) {
      items.splice(1, 0, [
        'script',
        { type: 'application/ld+json' },
        JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: ctx.pageData.title || ctx.siteData.title,
          description,
          url,
          mainEntityOfPage: { '@type': 'WebPage', '@id': url },
          datePublished:
            (ctx.pageData.frontmatter && ctx.pageData.frontmatter.date) || undefined,
          author: { '@type': 'Person', name: ctx.siteData.title },
          publisher: { '@type': 'Organization', name: ctx.siteData.title },
        }),
      ])
    }
    // 首页 LCP 元素就是这张头像，预加载可以把 LCP 提前几百毫秒
    if (page === 'index.md') {
      items.push(['link', { rel: 'preload', as: 'image', href: `${SITE_BASE}avatar.png` }])
    }
    return items
  },

  // 每篇文章末尾插一个「自适应智能广告」单元
  // 主题没有 article-after-content 插槽，这里在渲染后的 HTML 上注入到 </main> 之前（正文末尾、页脚之上）
  transformHtml(code, id, ctx) {
    if (process.env.NODE_ENV !== 'production') return code
    // 无障碍补丁（所有页面）：分页控件补 aria-label；无 main 地标时给容器补 role=main
    const a11y = [
      '<script>(function(){var f=function(){',
      'if(!document.querySelector("main,[role=main]")){var el=document.querySelector(".Layout .container")||document.querySelector(".vp-doc");el&&el.setAttribute("role","main")}',
      'var q=function(s,l){var e=document.querySelector(s);e&&e.setAttribute("aria-label",l)};',
      'q(".sugar-pagination .btn-prev","上一页");q(".sugar-pagination .btn-next","下一页");q(".sugar-pagination input","页码")',
      '};document.addEventListener("DOMContentLoaded",f);window.addEventListener("load",f)})();</script>',
    ].join('')
    const fm = (ctx.pageData && ctx.pageData.frontmatter) || {}
    // 首页 / 隐藏页（分类落地页、时间线、导航等）不插；单篇可用 frontmatter `adsense: false` 关闭
    if (fm.layout === 'home' || fm.hidden || fm.adsense === false) {
      return code.replace('</body>', a11y + '</body>')
    }
    const unit = [
      '<div class="adsense-auto">',
      '<ins class="adsbygoogle" style="display:block"',
      ` data-ad-client="${ADSENSE_CLIENT}"`,
      ' data-ad-format="auto" data-full-width-responsive="true"></ins>',
      '</div>',
      '<script>(function(){try{window.adsbygoogle=window.adsbygoogle||[];',
      'window.adsbygoogle.push({});}catch(e){}})();</script>',
    ].join('')
    if (code.includes('</main>')) return code.replace('</main>', unit + '</main>')
    return code.replace('</body>', unit + a11y + '</body>')
  },

  themeConfig: {
    nav: [
      { text: '首页', link: '/' },
      { text: '时间线', link: '/timeline' },
      { text: '常用导航', link: '/navigation' },
      { text: '订阅转换', link: 'https://sub.020417.xyz/' },
      { text: '关于', link: '/about' },
      { text: '隐私', link: '/privacy' },
    ],
    socialLinks,
    docFooter: { prev: '上一个', next: '下一个' },
    lastUpdated: { text: 'Last Updated', formatOptions: { dateStyle: 'full', timeStyle: 'medium' } },
  },

  // 构建结束后生成旧地址跳转页，并做两项产物级优化：
  //   1) 把主题自带首页背景 bg.webp（650×613，90KB）换成压缩版 bg-home.avif（325×306，29KB）
  //   2) 删除已无引用的原始背景图，避免白传流量
  //   2) 删除已无引用的原始背景图，避免白传流量
  async buildEnd(siteConfig) {
    const outDir = siteConfig.outDir

    const bgRe = /url\((['"]?)(?:\/less_is_more_cn)?\/assets\/bg\.[A-Za-z0-9_-]+\.webp\1\)/g
    let cssHits = 0
    for (const name of readdirSync(resolve(outDir, 'assets'))) {
      if (!name.endsWith('.css')) continue
      const file = resolve(outDir, 'assets', name)
      const css = readFileSync(file, 'utf8')
      if (!bgRe.test(css)) continue
      writeFileSync(file, css.replace(bgRe, `url(${SITE_BASE}bg-home.avif)`), 'utf8')
      cssHits++
    }

    let removed = 0
    for (const name of readdirSync(resolve(outDir, 'assets'))) {
      if (/^bg\.[A-Za-z0-9_-]+\.webp$/.test(name)) {
        rmSync(resolve(outDir, 'assets', name))
        removed++
      }
    }
    siteConfig.logger.info(`home bg optimized: ${cssHits} css, ${removed} unused asset removed`)

    const count = writeRedirectPages(outDir)
    siteConfig.logger.info(`redirect pages: ${count}`)
  },

  // 主题自带的 vite 插件需要继承，这里只补 SSR 外部化配置
  vite: {
    ...(blogTheme.vite || {}),
    ssr: {
      ...(blogTheme.vite?.ssr || {}),
      noExternal: ['@sugarat/theme', 'vitepress-plugin-product-card'],
    },
    plugins: [...(blogTheme.vite?.plugins || [])],
  },
})
