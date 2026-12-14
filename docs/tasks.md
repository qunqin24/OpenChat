# 常见任务手册

这里列出常见改动涉及的文件和步骤。先读[仓库指引](../AGENTS.md)，按实际范围选择[前台 UI/UX](design/frontend-ui-ux.md)、[后台 UI/UX](design/admin-ui-ux.md)或[功能文档](design/README.md)。修改生成源后要同步提交生成物，CI 会用 `git diff --exit-code` 检查。

## 加 API 端点

1. `api/openapi.yaml`：加 path、`operationId`、请求和响应的 schema。错误响应用统一的 `ApiError`。
2. `make generate-api`（重新生成 `openapi.gen.go` 和 `schema.d.ts`）。
3. 在 `internal/api/` 对应文件里实现 `ServerInterface` 的新方法：`httpx.DecodeJSON` 解 body，`httpx.Fail` 报错，`httpx.JSON` 回包。
4. **在 `router.go` 手工挂载**，想清楚放哪个组：公开 / `Require` / `Require`+`RequireAdmin`。没有默认保护：忘挂是 404，挂错组是越权。
5. **归属写进查询**：凡是按 id 读写用户自己的数据，SQL 里带 `user_id`（如 `GetConversation`），别人的数据读出来就是不存在；后台接口对非管理员回 404，不回 403。
6. 需要新 SQL，见下一节。
7. 前端：`api.GET/POST/...`（类型已在 `schema.d.ts` 里）加 `unwrap`，query key 登记进 `chat-core/src/query-keys.ts` 或 `adminKeys`。
8. 验证：`cd apps/server && go build ./... && go test ./...`。

## 加数据库查询

1. `internal/db/queries/<domain>.sql` 加 `-- name: Foo :one` 块（写法见 [conventions.md](conventions.md#sqlc)）。
2. `make generate-sql`（相关迁移必须已存在，sqlc 的 schema 来源就是迁移目录）。
3. handler 里 `s.q.Foo(ctx, sqlc.FooParams{...})`，错误过 `dbErr`。
4. 行到契约模型的转换加进 `mapping.go`（`toXxx`）。

## 加迁移

```bash
make migration name=add_something   # 生成带 goose 骨架的 SQL 文件
# 编辑 apps/server/internal/db/migrations/*_add_something.sql
make migrate                        # 本地应用（make ser 启动时也会自动跑）
```

- 用 `make migration` 生成编号，确保排在所有已有迁移之后。否则曾经升级的库会被 goose 拒绝启动，新库测试发现不了。CI 的 Migration order 任务会运行 `scripts/check-migration-order.sh`。
- Up 和 Down 都要写；每条迁移在事务里跑。
- 加了唯一索引，同步 `internal/api/server.go` 的 `conflictingField`。
- 改了表结构，通常要重跑 `make generate-sql` 并检查受影响的查询。

## 新增一条模型请求

按[模型请求与计费](design/usage-and-limits.md#新增模型请求)选择渠道、预留容量并记账。可对照 `internal/agent/compaction.go`。还要检查[上下文和思考块](design/conversations.md#思考块与工具调用)。

## 加对话事件

对话事件经 `GET /conversations/{conversationId}/events`（`streamConversationEvents`）送到页面。首条是 `snapshot`，后续为 `batch`。注意[两次落库之间的流式增量](design/conversations.md#流式推送)也会单独发布。

1. `internal/agent/events.go`：定义事件类型并加 `isEvent()`。
2. 发布：属于某个 run 的在 `execution.commit` 的变更里产生事件（`internal/agent/execution.go`）；不属于任何 run 的（标题、删除对话、子智能体变化）由 handler 调 `s.runner.Hub().Publish(conversationID, agent.Batch{Events: ...})`，不带 run id 和版本（例：`api/titles.go`）。
3. `api/openapi.yaml`：新增 `XxxEvent` schema，加进 `RunEvent` 的 `oneOf` 和判别映射。
4. `make generate-api`。
5. `internal/api/agent_mapping.go` 的 `toRunEvent` 加一个 `case`（没有映射的事件会被丢掉）。
6. 前端：影响转录或运行状态的，改 `chat-core/src/run-state.ts` 的 `applyBatch`；触发查询失效的，改 `chat-core/src/conversation-follow.ts`（网页和 App 共用的事件跟随循环）；导航等各端自己的事，在 `hooks/use-conversation-events.ts`（网页）和 `apps/mobile/src/hooks/events.ts`（App）。事件流的前端规则见 [design/frontend-chat.md](design/frontend-chat.md)。

## 加前端页面/路由

1. `src/routes/` 加文件：文件名即路径，`$id` 是参数，`_` 前缀是无路径布局。涉及聊天路由时先读[单一 ChatView 约定](design/frontend-chat.md#一个聊天页)。
2. 需要登录放在 `_authed.` 前缀下，需要管理员放在 `admin.` 前缀下。守卫在布局的 `beforeLoad` 里，页面本身不用查会话。
3. `routeTree.gen.ts` 由 vite 插件在开发或构建时自动更新，别手改。
4. 导航入口按需加到 `components/chat/Sidebar*`（聊天侧）或 `components/shadcn/layout/data/sidebar-data.ts` 的 `useSidebarData()`（后台）。

## 加后台表格/页面

遵守[后台 UI/UX](design/admin-ui-ux.md)，参照 `features/admin/users/`。服务端分页，`getRowId` 用记录 id，列名进 `meta.title`，所有字符串走 `t()`。数据 hook 放 `features/admin/use-admin.ts`，key 用 `adminKeys`。游标分页的表格用 `DataTableCursorPagination`（例：使用日志）。

## 搬一个 shadcn 组件

1. 按[后台 UI/UX](design/admin-ui-ux.md) 确认现有组件无法满足需求，再拷进 `components/shadcn/`，保留上游结构。
2. 硬编码的英文字符串全部换成 `t()`，locale key 加进 `en`、`zh` 两个文件。
3. 组件用到 portal（dialog、dropdown、popover、tooltip、select）时，确认 `shadcn-base.css`、`shadcn-theme.css` 里 `[data-slot]` 和 `[data-slot] *` 的覆盖对它生效。
4. 与上游的偏差写注释说明原因。

## 加环境变量

`internal/config/config.go` 的 `Load()` 里加字段（用 `env` / `envInt` / `envDuration` / `envList`，给安全的本地默认值），根目录 `.env.example` 加样例。前端的用 `VITE_` 前缀，经 `import.meta.env` 读，样例在 `apps/web/.env.example`，并在 `src/vite-env.d.ts` 里声明类型。注意存储配置只在后台，没有环境变量，见[存储驱动](design/storage-and-files.md)。

## 改用户可见文案

`packages/chat-core/locales/en/common.json` 和 `packages/chat-core/locales/zh/common.json` 同步加或改 key。`t()` 的 key 有类型约束，改完 `tsc --noEmit` 会指出漏掉的引用。

## 常见验证命令

```bash
make check                                  # lint + test + build（CI 另查生成码是否最新、go test -race、迁移顺序）
make generate                               # sqlc + openapi + genui 目录，全部重新生成
(cd apps/server && go test -race ./...)     # CI 用 -race
make test-web                               # chat-core、api-client、网页、App
make typecheck                              # 所有 TypeScript 包
pnpm --filter @openchat/web lint            # 仅网页 ESLint
```

### 数据库测试

`make test` 和 `make test-server` 优先使用 `TEST_DATABASE_URL`。未设置时，Makefile 取 `.env` 的 `DATABASE_URL`，将库名替换为 `openchat_test`。直接跑 `go test` 需要自行提供 `TEST_DATABASE_URL`，缺少连接串时带库测试会跳过。

每个包经 `internal/db/dbtest` 在同一服务器上用相同账号建库并迁移，库名为 `<原库名>_<包名>`。原库保持不变，包之间可以并行。测试库会跨次保留，不能依赖空表。需要独占数据时用专用库，如 `TestAdminDashboardFigures` 的 `dbtest.Pool(t, "api_dashboard")`。

单条测试可运行 `cd apps/server && go test ./internal/auth/ -run TestHashAndVerify -v`。

### 前端测试

共享逻辑在 `packages/chat-core` 用 Vitest 测试，夹具在 `chat-core/src/testing.ts`。网页自己的纯逻辑测试在 `apps/web/src/lib`。单独跑用 `pnpm --filter @openchat/chat-core test` 或 `pnpm --filter @openchat/web test`。组件改动还要检查 `tsc --noEmit`、`eslint .` 和 `vite build`。
