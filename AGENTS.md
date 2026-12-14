# OpenChat 仓库指引

OpenChat 由 Go API、React 网页和 Expo App 组成。网页包含用户前台与管理后台。两个客户端共用 TypeScript API 客户端、聊天逻辑和翻译。`CLAUDE.md` 指向本文件。

## UI/UX 强制规范

**凡是涉及 UI/UX 的改动，动手前必须阅读并遵守对应规范，完成后逐项核对其中适用的验收项。** 新功能、修复、重构中的界面变化，以及只改一个图标、文案、间距、动效或交互状态都适用。

| 实际影响范围 | 必读规范 | 组件与样式 |
| --- | --- | --- |
| 仅前台，包括聊天、登录注册、个人设置和 App | 只读[前台 UI/UX](docs/design/frontend-ui-ux.md) | 网页用 `.chat-ui`、`.n-auth`、`--n-*` 和 `n-` 类。App 用自身原生组件与主题。 |
| 仅后台，包括 `/admin` 页面和管理弹层 | 只读[后台 UI/UX](docs/design/admin-ui-ux.md) | `components/shadcn/`、`.shadcn-scope` 和后台语义令牌 |
| 共用组件、全局样式等同时影响前后台 | 两份都读，分别验收 | 共用逻辑放 `lib/`、`hooks/`，界面按各自设计系统实现 |

优先复用同一侧现有组件和变体，严禁混用两套设计系统。**纯 UI/UX 改动无需通读功能设计或另一侧的规范。** 同时改了数据、权限或业务流程，再按下方索引阅读相关功能文档。改 `apps/mobile/` 还需遵守 [App 工程指引](apps/mobile/AGENTS.md)。

## 项目结构

### 仓库根目录

| 路径 | 职责 |
| --- | --- |
| `apps/server/` | Go HTTP API、模型调用、工具运行、数据库和静态网页服务 |
| `apps/web/` | Vite + React 网页，前台与后台各有独立的组件和样式 |
| `apps/mobile/` | Expo / React Native 客户端，`assets/` 放资源，`plugins/` 和 `scripts/` 处理原生构建与资源生成 |
| `packages/api-client/src/` | 共享 API 客户端、错误类型和事件流解析。`schema.d.ts` 是生成物 |
| `packages/chat-core/src/`、`packages/chat-core/locales/` | 网页和 App 共用的消息处理、发送与流式状态、查询键、模型图标映射和中英文文案 |
| `api/` | 契约源文件 `openapi.yaml` 和生成式界面目录 `genui-catalog.json` |
| `scripts/`、`patches/` | 校验迁移顺序、同步 GenUI 和模型图标、嵌入网页构建产物，以及 pnpm 依赖补丁 |
| `design/`、`docs/` | 根目录 `design/` 放品牌图稿。开发手册、部署、研究与发布记录在 `docs/`，设计规范和功能约束在 `docs/design/` |
| `deploy/`、`.github/workflows/` | 部署用 Compose、Caddy 与环境示例，以及 CI、服务端和 Android 发布流程 |
| `Makefile`、`docker-compose.yml`、`pnpm-workspace.yaml` | 常用任务、本地 Postgres 与 MinIO、JS 工作区配置 |
| `bin/`、`data/`、`apps/server/data/` | 本地编译产物和运行时数据，后两者随启动目录和配置变化。不要提交上传文件、`secret.key` 或 `.env` |

### Go 服务端

`apps/server/cmd/openchat` 是服务和迁移入口，`cmd/adminctl` 管理账号，`cmd/evalhistory` 评测历史对话检索。下表路径相对 `apps/server/internal/`。

| 目录 | 职责 |
| --- | --- |
| `api/`、`httpx/` | 路由挂载、请求处理、业务编排、HTTP 中间件和错误响应 |
| `auth/`、`secrets/`、`approvals/` | 身份与会话、凭证加密、插件和浏览器操作的确认等待 |
| `agent/`、`llm/`、`providers/` | run 执行、上下文与事件流，统一模型请求和响应类型，服务商协议适配 |
| `catalog/`、`usage/` | 模型目录、能力和覆盖设置，用量计量与费用计算。渠道选择和容量校验由 `api/` 编排 |
| `db/migrations/`、`db/queries/`、`db/sqlc/`、`db/dbtest/` | 按顺序存放迁移、手写查询、生成的 Go 数据访问代码和测试库辅助函数 |
| `tools/`、`browser/`、`imagesearch/` | 模型工具、网页搜索与读取、受控 Chromium 浏览和图片搜索 |
| `plugins/`、`codemode/`、`skills/`、`schedule/` | MCP 服务、插件脚本执行、技能版本和定时任务周期计算 |
| `memory/`、`words/`、`genui/` | 用户记忆与对话快照、提取用户消息原文、生成式界面目录与提示 |
| `storage/`、`doctext/`、`webui/` | 本地和对象存储、文档文字提取、嵌入并提供网页静态文件 |
| `config/`、`logging/` | 服务启动配置、结构化日志和上下文信息 |

### 网页与 App

下表路径相对 `apps/web/`。网页从 `src/main.tsx` 启动，`@/` 指向 `src/`。

| 目录 | 职责 |
| --- | --- |
| `src/routes/`、`src/router.tsx` | TanStack Router 文件路由、布局守卫和路由器配置 |
| `src/components/chat/`、`src/components/auth/`、`src/components/ui/` | 聊天及个人设置、登录注册、前台菜单和确认弹窗 |
| `src/features/admin/`、`src/components/shadcn/` | 后台业务页面和数据请求，以及后台布局、基础控件和表格 |
| `src/features/auth/`、`src/hooks/`、`src/lib/`、`src/stores/` | 认证与会话、React hooks、网络和浏览器工具、Zustand 状态 |
| `src/styles/`、`src/assets/`、`public/` | 样式入口 `globals.css` 与分区样式、构建时资源和静态文件。模型标志在 `public/model-icons/` |
| `src/config/`、`src/types/` | 前端配置和类型声明 |
| `build/`、`dist/` | `build/` 是 Vite 构建辅助源码。`dist/` 是构建产物，`make build-web` 将其复制到 `apps/server/internal/webui/dist/` 供 Go 嵌入 |

App 的 `apps/mobile/src/app/` 放 Expo Router 页面，`components/` 放原生界面，`theme/` 放主题，`hooks/` 和 `lib/` 负责平台交互。共享业务逻辑放 `packages/chat-core/`。

## 功能文档

涉及业务逻辑时，修改前先读所涉及功能的文档。跨模块时一并检查各自的约束。

| 改动范围 | 对应文档 |
| --- | --- |
| 接口、SQL、生成代码、测试 | [代码约定](docs/conventions.md) · [任务与验证](docs/tasks.md) |
| 消息、run、上下文、记忆 | [对话与转录](docs/design/conversations.md) · [参考聊天记录](docs/design/chat-history-plan.md) · [子智能体](docs/design/sub-agents.md) |
| 模型选择、计费、文件 | [用量与上限](docs/design/usage-and-limits.md) · [存储与附件](docs/design/storage-and-files.md) |
| 用户、权限、输入检查 | [认证](docs/design/auth.md) · [内容审核](docs/design/moderation.md) |
| 聊天路由、数据、流式同步 | [聊天页与数据约定](docs/design/frontend-chat.md) |
| 搜索、网页、研究 | [联网](docs/design/web-tools.md) · [浏览器](docs/design/browser-plan.md) · [深度研究](docs/design/deep-research-plan.md) |
| 工具与自动化 | [技能](docs/design/skills-plan.md) · [插件](docs/design/plugins-plan.md) · [定时任务](docs/design/scheduled-tasks.md) |
| 文档与多媒体 | [写作块](docs/design/writing-blocks.md) · [图片生成](docs/design/image-generation-plan.md) · [语音输入](docs/design/speech-input-plan.md) |

## 命令

在仓库根目录运行。首次用 `make setup` 安装依赖并创建环境文件。可用 `make up` 启动 Postgres 和 MinIO，或将 `DATABASE_URL` 指向已有的 Postgres 18。

- `make ser` 启动 API（8080，自动迁移），`make web` 启动 Vite（5173，代理 `/api`）。
- `make test-server` 跑 Go 测试。未提供 `TEST_DATABASE_URL` 且 `.env` 无 `DATABASE_URL` 时，带库测试会跳过。
- `make test-web` 跑共享包、网页和 App 测试。`make typecheck` 检查所有 TypeScript 包。
- `make check` 跑 lint、测试和构建。CI 另查生成码、Go 竞态和迁移顺序，见[验证命令](docs/tasks.md#常见验证命令)。

## 生成的代码

只改源文件，禁止手改标有 `DO NOT EDIT` 的文件、`internal/db/sqlc/*` 和 `routeTree.gen.ts`。

- 改 `api/openapi.yaml` 后跑 `make generate-api`，同时更新 Go 和 TypeScript 契约。保持 TypeScript 5.9.3。
- 用 `make migration name=...` 新建迁移，编号必须排在所有已有迁移之后。改迁移或查询后跑 `make generate-sql`。
- 改 `api/genui-catalog.json` 后跑 `make generate-genui`。`make generate` 一次生成 sqlc、API 契约和 GenUI 目录。

## 后端约定

- 在 `internal/api/router.go` 手工选择路由保护分组。把 `user_id` 写进归属查询，越权访问和非管理员访问后台均返回 404。降级或停用账号前取 `LockAdminMembership`。
- 为普通对话新增 run 入口时，必须调用 `lockLive`、`requireRevised`、`prepareSnapshot` 和 `createRun`。删除前核对[锁顺序、子智能体和文件清理](docs/design/conversations.md#删除对话会取消-run)。
- 用户新输入先审后发，构造模型上下文时过滤 `blocked`。读上传文件走 `agent.attachmentResolver` 核对收据。模型提供的网页地址走 `GuardedClient`，浏览器流量走 `browser.Proxy`。
- 选聊天模型走 `pickChannel`，请求带 `User`，按 `Begin → Reserve → Stream → End` 记账。计费和容量用 SQL `numeric`。日志带上下文，敏感凭证不得入日志。
- 给模型的提示词、工具说明和结果用英文。新工具默认不给子智能体，需支持并发或实现 `agent.SequentialTool`。

## 前端约定

- `chat-core` 不依赖 React 或浏览器全局对象。服务端数据用 TanStack Query，筛选键保留 `placeholderData: (previous) => previous`。流式与 UI 状态用 Zustand。
- 路由守卫放在布局的 `beforeLoad`，取会话用 `currentSession(queryClient)`。聊天页只保留一个 `ChatView`，刷新消息用 `refreshNewestMessages`，不要对消息键调用 `invalidateQueries`。
- 切换账号时清理查询缓存、聊天状态和本地持久缓存。记忆和摘要不落本地缓存。
- 用户文案用 `t()`，同步更新 `zh` 和 `en`。动效遵守 `prefers-reduced-motion`。

更多入口见[设计索引](docs/design/README.md)和[开发文档](docs/README.md)。功能细节维护在对应文档，通用说明有冲突时以功能设计和源码为准。
