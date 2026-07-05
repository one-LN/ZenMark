# ZenMark 项目索引

最后更新：2026-06-27

## 项目定位

ZenMark v5.0 是一个自托管 AI 书签管理器，后端使用 Express，前端使用原生 JavaScript + 预构建 Tailwind CSS。当前已支持家庭共享账户、桌面/卡片/列表视图、AI 队列、整理中心、SQLite 优先存储和 Docker 部署。主运行数据位于 `data/`，封面、图标和背景分别保存到 `public/covers/`、`public/icons/`、`public/backgrounds/`。

## 快速入口

| 入口 | 作用 |
| --- | --- |
| `server.js` | 服务端入口：加载环境变量、初始化数据、挂载静态资源和 API 路由、启动 Express。 |
| `public/index.html` | 前端页面外壳：加载 CSS、Font Awesome 和所有 `window.ZM` 前端模块。 |
| `public/app.js` | 前端主控：初始化状态、绑定事件、分发卡片动作、导入导出、检测链接。 |
| `routes/bookmarks.js` | 书签 CRUD、分页搜索、批量操作、健康概览和家庭权限校验。 |
| `routes/account.js` | 家庭账户、登录、邮箱验证码、成员管理和邀请码。 |
| `utils/data.js` | 书签数据读写入口，优先使用 SQLite，并保留 JSON 镜像兼容旧脚本。 |
| `utils/family-store.js` | 家庭账户、成员、会话、邀请码和 library 隔离。 |
| `services/metadata-analysis.js` | 抓取网页元信息并调用 AI 生成标题、描述、分类和标签。 |
| `services/inference-client.js` | 统一 AI Provider 推理层：OpenAI-compatible、xAI、Gemini、DeepSeek。 |

## 目录结构

```text
.
├── server.js                    # Express 入口
├── package.json                 # 依赖和 npm scripts
├── Dockerfile                   # Docker 镜像构建
├── docker-compose.yml           # Docker Compose 部署
├── AGENTS.md                    # Codex/Agent 项目规则
├── data/                        # SQLite、JSON 镜像、任务、账户等运行数据
├── public/                      # 前端页面、脚本、样式、封面资源
├── routes/                      # Express API 路由
├── services/                    # 业务服务和外部服务集成
└── utils/                       # 通用工具、数据读写、URL/标签处理
```

根目录中的 `server.*.log` 和 `ScreenShot_*.png` 是本地运行或调试产物，不是核心源码入口。

## 后端路由

| API 前缀 | 文件 | 说明 |
| --- | --- | --- |
| `/api/auth/status` | `server.js` | 返回访问模式、family 登录状态和当前 library。 |
| `/api/account` | `routes/account.js` | 家庭空间、登录/退出、邮箱验证码、成员、邀请码和所有权转移。 |
| `/api/bookmarks` | `routes/bookmarks.js` | 获取、创建、更新、删除书签；分页搜索、批量更新、健康概览。 |
| `/api/extract` | `routes/ai.js` | 对单个 URL 做 AI 元数据提取。 |
| `/api/fetch-cover` | `routes/cover.js` | 获取或刷新书签封面；查询封面队列状态。 |
| `/api/config` | `routes/config.js` | 返回截图服务配置，当前包含 `/api/config/screenshot`。 |
| `/api/synonyms` | `routes/synonyms.js` | 标签同义词管理、同义词应用、标签相似度分析。 |
| `/api/export` | `routes/export.js` | 导出书签，支持 JSON、HTML、CSV。 |
| `/api/import` | `routes/import.js` | 导入 JSON、CSV、HTML 书签文件；支持异步任务、暂停、恢复。 |
| `/api/check-links` | `routes/links.js` | 批量检测链接、单条检测、删除失效链接。 |
| `/api/bookmarks` | `routes/links.js` | 兼容挂载失效链接删除相关接口。 |
| `/api/tags` | `routes/tags.js` | 汇总并返回所有标签。 |
| `/api/whitelist` | `routes/whitelist.js` | 链接检测白名单管理。 |
| `/api/ai` | `routes/ai-queue.js` | 后台 AI 队列查看、入队、暂停、继续和重试。 |
| `/api/tasks` | `routes/tasks.js` | 后台任务历史。 |
| `/api/backgrounds` | `routes/backgrounds.js` | 桌面背景库上传、选择和删除。 |

## 服务层

| 文件 | 说明 |
| --- | --- |
| `services/inference-client.js` | AI Provider fallback、JSON schema 校验、embedding 调用。 |
| `services/ai.js` | AI Prompt 和兼容旧调用的 AI 工具。 |
| `services/metadata-analysis.js` | 聚合网页抓取、现有分类、AI 结果标准化和本地分类兜底。 |
| `services/scraper.js` | 抓取网页标题、描述、Open Graph 信息；下载并保存图片。 |
| `services/screenshot.js` | HQAPI、thumbnail.ws、Google PageSpeed 截图服务封装。 |
| `services/cover-fetcher.js` | 根据书签 ID/URL 获取封面并写回书签数据。 |
| `services/cover-queue.js` | 封面抓取后台队列、并发控制、队列状态。 |
| `services/tag-analysis.js` | 标签相似度分析，AI 不可用时使用本地相似度兜底。 |
| `services/ai-queue.js` | 后台 AI 识别队列和任务恢复。 |
| `services/task-store.js` | 后台任务持久化。 |
| `services/search-fallbacks.js` | 搜索摘要兜底。 |
| `services/site-resolvers.js` | 常见站点 URL/元信息适配。 |

## 工具层

| 文件 | 说明 |
| --- | --- |
| `utils/data.js` | 书签数据读写统一入口，优先 SQLite，兼容 JSON 镜像。 |
| `utils/bookmark-store.js` | SQLite 书签存储和索引。 |
| `utils/family-store.js` | 家庭账户、成员、会话、邀请码、library 隔离和权限辅助。 |
| `utils/access-control.js` | `open/public/private/family` 访问控制。 |
| `utils/url.js` | URL 规范化、内存去重索引、重复 URL 查找。 |
| `utils/synonyms.js` | 标签同义词、分类猜测、分类归并。 |
| `utils/helpers.js` | 字符串清洗、ID 生成、URL 校验、HTML/CSV 转义。 |
| `utils/constants.js` | 计时参数和 `public/covers/` 路径常量。 |
| `utils/bookmark-html.js` | 浏览器书签 HTML 文件解析。 |

## 前端模块

前端脚本在 `public/index.html` 中按顺序加载，全部通过 `window.ZM` 共享命名空间：

| 顺序 | 文件 | 说明 |
| --- | --- | --- |
| 1 | `public/utils.js` | HTML 转义、URL 工具、Toast、确认弹窗、搜索历史。 |
| 2 | `public/api.js` | `requestJson` 和 API 请求封装。 |
| 3 | `public/drag.js` | 横向筛选栏拖拽滚动。 |
| 4 | `public/filter.js` | 分类、标签、域名、搜索过滤和排序。 |
| 5 | `public/render.js` | 卡片/列表渲染、封面填充。 |
| 6 | `public/theme.js` | 深色/浅色/系统主题、玻璃透明度、标题图标长按弹层。 |
| 7 | `public/modal.js` | 新增/编辑弹窗、AI 提取、标签输入、同义词管理、删除确认。 |
| 8 | `public/shortcuts.js` | 快捷键和响应式布局处理。 |
| 9 | `public/app.js` | 初始化、状态管理、动作分发、导入导出、链接检测、整理中心和家庭共享弹窗。 |
| 10 | `public/selection.js` | 懒加载模块：长按多选、批量删除、批量打标签、批量分类、批量 AI 分析。 |
| 11 | `public/ai-analysis.js` | 懒加载模块：AI 标签相似度分析入口。 |

## 数据和资源

| 路径 | 说明 |
| --- | --- |
| `data/bookmarks.sqlite` | 主书签 SQLite 数据库。 |
| `data/bookmarks.json` | JSON 镜像和旧脚本兼容数据。 |
| `data/family-accounts.json` | 家庭账户、会话、邀请码、邮箱验证记录。 |
| `data/tasks.json` | 后台任务历史。 |
| `data/synonyms.json` | 标签同义词持久化数据。 |
| `data/whitelist.json` | 链接检测白名单。 |
| `public/covers/*.webp` | 已下载或生成的本地封面图片。 |
| `public/icons/*` | 家庭图标和站点图标。 |
| `public/backgrounds/*` | 桌面背景库。 |
| `public/dist/tailwind.css` | 预构建 Tailwind CSS，页面直接引用。 |
| `public/vendor/fontawesome/zenmark-icons.css` | Font Awesome 实际使用图标子集。 |

## 运行命令

```bash
npm install
npm start
```

默认端口是 `8080`，可通过 `PORT` 环境变量覆盖。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| `GEMINI_API_KEY` | Gemini AI Provider。 |
| `DEEPSEEK_API_KEY` | DeepSeek AI Provider。 |
| `XAI_API_KEY` | xAI Provider。 |
| `OPENAI_API_KEY` | OpenAI Provider。 |
| `OPENAI_BASE_URL` | OpenAI 兼容接口 Base URL，可选。 |
| `OPENAI_MODEL` | OpenAI 兼容接口模型名，可选。 |
| `HQAPI_KEY` | HQAPI 截图服务。 |
| `THUMBNAIL_KEY` | thumbnail.ws 截图服务。 |
| `SCREENSHOT_SERVICE` | 截图服务选择：`auto`、`hqapi`、`thumbnail`、`google` 等。 |
| `PORT` | Express 服务端口。 |
| `ZENMARK_ACCESS_MODE` | 访问模式：`open`、`public`、`private`、`family`。 |
| `ZENMARK_ACCESS_TOKEN` | public/private 模式访问令牌。 |
| `ZENMARK_SMTP_HOST` / `ZENMARK_SMTP_PORT` / `ZENMARK_SMTP_USER` / `ZENMARK_SMTP_PASS` / `ZENMARK_SMTP_FROM` | 家庭账户邮箱验证码 SMTP 配置。 |
| `JINA_READER_ENABLED` | 是否启用 Jina Reader 抓取兜底。 |
| `SEARCH_FALLBACK_ENABLED` | 是否启用搜索摘要兜底。 |
| `AI_QUEUE_AUTO_RECOVER` | 服务重启后是否自动继续 AI 队列。 |
| `SCRAPE_MAX_BYTES` | metadata 抓取响应体上限。 |
| `IMPORT_AI_CONCURRENCY` | 导入时 AI 分析并发数。 |
| `COVER_QUEUE_CONCURRENCY` | 封面队列并发数。 |
| `COVER_QUEUE_INTERVAL_MS` | 封面队列任务间隔。 |

## 维护约束

- API 路径和请求/响应形状需要保持向后兼容，前端直接依赖这些接口。
- 运行数据位置必须保持在 `data/`，Docker 部署会把该目录挂载为 volume。
- 后端代码使用 CommonJS：`require` / `module.exports`。
- 前端模块依赖 `window.ZM` 全局命名空间和 `public/index.html` 中的加载顺序。
- 用户可见文案和项目注释优先使用中文。
- 日志建议继续使用 `[Tag]` 前缀风格。
- 修改 Tailwind 样式后需要重新生成 `public/dist/tailwind.css`。
