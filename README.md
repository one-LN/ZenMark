# ZenMark

ZenMark 是一款自托管智能书签管理器，支持 AI 识别、家庭共享账户、桌面/卡片/列表三种视图、多格式导入导出、链接检测、封面抓取和整理中心。

## 功能特性

- **三种浏览模式**：卡片模式、列表模式、桌面文件夹模式。
- **AI 智能识别**：根据 URL 和网页元信息补全标题、描述、分类、标签。
- **家庭共享账户**：首位注册用户为 owner，可邀请成员加入；成员只能管理自己创建的书签，owner 可管理全家书签。
- **邮箱验证码**：支持 SMTP 发送注册/加入验证码。
- **多格式导入导出**：支持 JSON、HTML bookmarks、CSV。
- **链接检测和白名单**：检测失效/未知链接，并可把可信域名加入白名单。
- **整理中心**：聚合待确认 AI、未知链接、重复链接、低质量封面、后台任务等整理入口。
- **自定义视觉**：日夜模式、背景图、全局玻璃透明度控制。
- **Docker 部署**：提供 Dockerfile 和 docker-compose.yml。

## 技术栈

- **后端**：Node.js 22 + Express 4
- **前端**：原生 JavaScript + 预构建 Tailwind CSS
- **存储**：SQLite 优先，并保留 JSON 镜像/兼容数据
- **图片处理**：sharp/libvips
- **容器化**：Docker / Docker Compose

## 本地运行

```bash
npm install
cp .env.example .env
npm start
```

访问 `http://localhost:8080`。

## Docker 部署

```bash
cp .env.example .env
# 编辑 .env，至少确认 ZENMARK_ACCESS_MODE、SMTP 和 AI/截图服务配置
docker compose up -d --build
```

默认 compose 使用 `ZENMARK_ACCESS_MODE=family`。首次打开后创建家庭空间，首个注册用户会成为 owner。

持久化目录：

- `./data:/app/data`
- `./public/covers:/app/public/covers`
- `./public/icons:/app/public/icons`
- `./public/backgrounds:/app/public/backgrounds`

## 关键环境变量

| 变量名 | 说明 | 必填 |
| --- | --- | --- |
| `ZENMARK_ACCESS_MODE` | `open` / `public` / `private` / `family`，部署建议使用 `family` | 否 |
| `ZENMARK_ACCESS_TOKEN` | `public/private` 模式的访问令牌；`family` 模式请留空 | 否 |
| `ZENMARK_SMTP_HOST` | SMTP 主机，用于发送邮箱验证码 | 否 |
| `ZENMARK_SMTP_PORT` | SMTP 端口，默认 `587` | 否 |
| `ZENMARK_SMTP_SECURE` | SMTP 是否使用 secure 连接 | 否 |
| `ZENMARK_SMTP_USER` | SMTP 用户名 | 否 |
| `ZENMARK_SMTP_PASS` | SMTP 密码或授权码 | 否 |
| `ZENMARK_SMTP_FROM` | 验证码邮件发件人 | 否 |
| `GEMINI_API_KEY` | Gemini API Key | 否 |
| `XAI_API_KEY` | xAI API Key | 否 |
| `DEEPSEEK_API_KEY` | DeepSeek API Key | 否 |
| `OPENAI_API_KEY` | OpenAI 或兼容接口 API Key | 否 |
| `OPENAI_BASE_URL` | OpenAI 兼容接口地址 | 否 |
| `OPENAI_MODEL` | OpenAI 兼容接口模型名 | 否 |
| `JINA_READER_ENABLED` | 是否启用 Jina Reader 抓取兜底 | 否 |
| `SEARCH_FALLBACK_ENABLED` | 是否启用搜索摘要兜底 | 否 |
| `SCREENSHOT_SERVICE` | `hqapi` / `thumbnail` / `google` / `none` | 否 |
| `HQAPI_KEY` | HQAPI 截图服务 Key | 否 |
| `THUMBNAIL_KEY` | Thumbnail.ws 截图服务 Key | 否 |
| `AI_QUEUE_AUTO_RECOVER` | 重启后是否自动继续 AI 队列，默认关闭 | 否 |
| `SCRAPE_MAX_BYTES` | metadata 抓取响应体上限 | 否 |

## 常用检查

```bash
npm run check:bad-scrape
npm run check:performance-budget
```

## License

MIT
