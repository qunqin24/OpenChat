# 已知坑（agent 易错清单）

按「踩过的坑」和「容易犯的错」组织，每条都对应代码里的真实机制。通用规则见[仓库指引](../AGENTS.md)，具体约束见[功能设计](design/README.md)。

## 生成物

- **手改生成文件是返工的开始**：`internal/db/sqlc/*`、`internal/api/openapi.gen.go`、`apps/web/src/routeTree.gen.ts`、`packages/api-client/src/schema.d.ts` 全部 `DO NOT EDIT`。改源头（`queries/*.sql`、`api/openapi.yaml`、`routes/*`）再生成。
- 改了 `openapi.yaml` 或 `queries/*.sql` 不跑 `make generate`：CI 的 `git diff --exit-code` 会红。
- TypeScript 被 pin 在 5.9.3（根 `package.json`）。升 TS 会弄死 `openapi-typescript`：它要 JS 编译器 API，TS 7 的原生移植版没有。

## 后端

- **新端点忘挂 `router.go`**：生成代码只提供方法，挂载是手工的。忘挂 = 404；挂错组 = 权限漏洞。没有兜底。
- **越权读要 404，不要 403**：`GetConversation` 把 `user_id` 写进查询；后台接口对非管理员回 404。回 403 等于告诉对方资源存在。
- `pgx.ErrNoRows` 不过 `dbErr` 会变成 500 而不是 404。
- 新唯一索引不进 `conflictingField`：唯一冲突报 500，表单拿不到字段错误。
- **事件流已经切成 SSE 之后，`httpx.Fail` / `http.Error` 无效**（状态行已发出）。这只适用于 `GET /conversations/{id}/events`（`streamConversationEvents`）：它在 `NewSSEWriter` 之后出错只能结束这条流，客户端从新的快照重连。创建消息的 `POST /conversations/{id}/messages` 不是流，返回 202 加 JSON，照常 `httpx.Fail`。
- 别给 `http.Server` 加 `WriteTimeout`，也别加全局 middleware 超时：会把事件流切断。
- 回答是服务器上的 run，不属于发起它的请求：别让它的提交依赖请求的 context（run 的提交用自己的带超时的 context，`agent/execution.go`）。handler 里提交后的收尾（删文件、停 run）要用 `context.WithoutCancel(ctx)`，否则客户端一断开就半途而废。
- `email`/`name` 的唯一性在 `lower()` 索引上：别加按原文的 `UNIQUE`。
- 登录失败路径必须等时：`DummyVerify` 不是装饰，删掉会泄露邮箱是否注册。

## 前端

- **openapi-fetch 不抛错**：必须过 `unwrap()`，否则 4xx 静默通过。
- 新建 api client 丢了 `credentials: 'include'`：cookie 不发送，所有请求都表现为未登录。
- **key 带过滤条件的 query 没写 `placeholderData: (previous) => previous`**：改条件的瞬间界面清空。这是硬性约定，不是优化。
- 把流式文本塞进 TanStack Query：每秒多次 `setQueryData` 会冲垮缓存。流式中间态属于 `stores/chat-store.ts`。
- 直接渲染服务端 `error.message`：没本地化。auth 错误走 `SERVER_ERRORS` 的 code 映射，其他错误用 `OpenChatError.code` 选文案。
- `form.watch()`：React compiler 没法围着它做 memo，用 `useWatch`。
- zod schema 放模块顶层：`t()` 不可用，规则也可能需要组件状态；在组件里构建。
- 对消息键 `invalidateQueries`：消息列表从尾部分页，整键失效会把读者翻开的旧页全部重新下载，用 `refreshNewestMessages`（见 AGENTS.md）。

## 样式（本仓最高发的 bug 源）

- Tailwind 4 的 `border` 只有宽度没有颜色：出黑框的第一嫌疑人。检查元素是否在正确的作用域类里。
- Radix portal 在 `<body>` 下、作用域之外：给 shadcn 写覆盖，`[data-slot]` 和 `[data-slot] *` 两个选择器都要写。
- 把 `shadcn-base.css` 的规则挪出 `@layer base`：无 layer 的规则胜过所有 cascade layer，`border-transparent` 会被画成实线。
- 把 `focus.css` 的 `:focus-visible` 全局化：shadcn 组件叠出双层 ring。
- 同一个属性在 `chat-theme.css` 和后面导入的聊天样式表里各写一遍：后者按导入顺序赢，前面那份就是死代码，改它没有效果。属性只放一处。
- 在模块顶层调 `t()`：i18n 实例未必就绪，也脱离 React 生命周期；做成 hook。

## 安全

- 任何日志或错误信息里都不能出现密码、token 原文（库里只存哈希是有意的）。
- `RequireAdmin` 必须挂在 `Require` 之内：它假设上下文里已有用户。
- 给自助端点加参数前先想：`UpdateOwnProfile` 刻意没有 role / disabled 字段，那是权限边界，不是遗漏。
- `.env` 不入库；新的密钥只以占位形式进 `.env.example`。

## 模型服务商

- **Sonnet 5.5 / Opus 5.5 在工具结果之后会扣住正文，再一次发出（Anthropic 的已知问题，2026-11 未修）**：对话最后一条是 `tool_result` 时（联网搜索、读网页之后写回答那一轮最常见），上游先停 5~10 秒、一个字节都不发，然后在零点几秒到两秒内把 1,000 多字一起发来；页面上就是「停住，然后一大段突然冒出来」。
  - 触发条件只看当前这一轮：工具调用在更早、已经答完的轮次里不触发；把同样的内容当普通文字发，就正常流式。
  - 关不掉：`thinking` 设 `between_tools`、`effort: "low"`、`display: "omitted"` 都一样。
  - 只有这两个模型：同一请求换 Sonnet 5、Haiku 5.5 是正常流式。Bedrock 上一样，与中转无关。
  - 上报：[anthropics/anthropic-sdk-python#1960](https://github.com/anthropics/anthropic-sdk-python/issues/1960)、[anthropics/claude-code#96439](https://github.com/anthropics/claude-code/issues/96439)。
  - 排查经过：先怀疑过中转、OpenResty、浏览器到服务端的网络、思考摘要，都排除了。证据是在 Anthropic 适配器读 HTTP 响应体的地方记录每次 `Read` 的时间：数据进来时就已经成块。之后把那次请求原样发给官方，并逐项改动（工具结果改成文字、关思考、降低思考强度、换模型）。
  - 怎么认：服务端日志 `model stream paused`（上游停 3 秒以上才记，`agent/execution.go` 的 `noticePause`），以及用量里 `first_token_ms` 很大、而输出 token 多得不像那点时间写得出来。
  - **别在我们这边「修」**：把工具轮改写成普通文字能绕开它，但会让网页内容以用户的名义出现在上下文里（提示注入更容易），还会改掉之前的消息、让思考块签名失效（见[思考块与工具调用](design/conversations.md#思考块与工具调用)）。能做的只在显示上：停住时显示「仍在生成…」，到的一大段按之前的速度流出（[聊天页与前端约定](design/frontend-chat.md)的「流式文字的显现」）。
- 上游在回答中途停几秒、再一次补发，其他模型也会有（2026-11 线上 GPT-6.1 Terra 停过 9.4 秒和 12 秒），只是没有固定的触发条件。看到「一大段冒出来」，先查 `model stream paused` 日志，再去怀疑我们的推送和显示。
