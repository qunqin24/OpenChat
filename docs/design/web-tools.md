# 联网：搜索与读网页

模型的两个联网工具在 `apps/server/internal/tools`，只有对话开着联网时才提供（`UsesWeb`）。后台「联网搜索」设置在 `api/web_search.go`。

## 请求与结果检查

- 搜索后端支持 `recency` 和 `sites` 时先传给后端，`WebSearch.Run` 对返回结果再过滤一次。模型用错工具时调整提示词或工具说明，保留模型的原始输出。
- 转录写入前经 `agent.EncodeParts` 和 `PlainText` 清理 NUL，避免直接写入 `parts` 或 `content` 时被 Postgres 拒绝。
- 链接悬浮卡片（`api/link_previews.go`、`MarkdownLink`）只请求 `ToolResultMentions` 确认在本对话工具结果中出现过的地址。经 `GuardedClient` 访问，原地址和重定向地址都要查 `Blocklist`。悬停不能触发对模型随意拼出的 URL 的请求，查询参数可能携带对话内容。

## 模型原生联网搜索

- 后台「联网搜索」保留总开关，在「搜索服务」中用滑块二选一，切换立即保存。沿用已有的 `web_search.preferNative` 字段，`false`（默认）只用第三方搜索，`true` 只用模型原生联网。切换保留第三方服务、密钥及搜索参数。网页读取（`web_fetch`）独立设置，用户仍可在对话里关闭联网。
- 黑名单里有规则时不能选择原生联网，界面和接口同时限制。保存非空名单会关闭原生联网，清空名单后需要管理员手动切换。
- 模型市场的「原生联网」标记表示至少一个已配置渠道的协议与该模型匹配。渠道停用或站点关闭联网时仍显示能力标签，渠道启停状态单独展示。市场和执行共用 `api.nativeSearchOptions` 和 `resolveSearchTool`，并检查模型类型和工具调用设置。执行以本次请求实际选中的渠道为准，换渠道后重新判断。兼容中转是否真正转发搜索工具仍取决于上游。
- 后台「模型市场 → 模型设置 → 用途与能力 → 原生联网工具」按模型 ID 设置。默认自动识别（`model_overrides.native_search_tool` 为空），按模型名称和渠道协议选择。可单独关闭（`off`）或为自定义模型名指定工具。选回自动识别只清除这一项，重置整个模型会清除全部覆盖。原生工具只对启用了工具调用的文本模型生效，不能绕过站点模式、黑名单或对话开关，也不改变第三方搜索。
- 可选工具按渠道协议给出。Responses 用 `web_search`，OpenAI 和 OpenAI 兼容渠道还可选择旧版 `web_search_preview`。Messages 用 `web_search_20250305`，Gemini 用 `google_search`，兼容百炼扩展的 Chat Completions 可用 `enable_search`。手动指定前应确认上游支持相应扩展。保存时至少一个已配置渠道须匹配，运行时仅在匹配的渠道上生效。更换渠道或协议后重新判断，不自动改写模型的选择。
- [OpenAI Responses](https://developers.openai.com/api/docs/guides/tools-web-search) 和 [xAI Responses](https://docs.x.ai/developers/tools/web-search) 用 `web_search`，[Claude Messages](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) 用 `web_search_20250305`，[Gemini](https://ai.google.dev/api/generate-content) 用 `googleSearch`，[百炼](https://help.aliyun.com/zh/model-studio/web-search/) 的部分通义模型走 Chat Completions 的 `enable_search` 或 Responses 的 `web_search`。原生搜索由服务商执行，搜索费用可能另收。用量账本继续按模型请求记录 token。
- 原生请求不同时声明本地 `web_search`，其他工具（包括 `web_fetch`）保留。服务商返回的引用经 `providers.WebSources` 转为有数量及长度上限的 HTTP(S) 链接，不把服务商执行的工具再派发给本地。原生模式下，模型或渠道不支持时不提供搜索工具。如果渠道在产生任何输出前明确拒绝搜索工具或工具组合，本次运行会在不使用搜索的情况下重试，不向第三方服务发送查询。第三方搜索的测试接口只在第三方模式可用。

## `web_search`（`websearch.go`、`freesearch.go`）

- 后端是 `Searcher` 接口：Tavily（要 key），或免 key 的 Exa / Parallel / Firecrawl / Keenable 轮流用（`FreeSearch`，某家限流或出错就换下一家，四家都失败才算失败）。
- 结果给模型的是标题、链接和摘要；后台的「压缩」设置决定给摘要、截断的正文还是整篇正文（上限 `fetchMaxChars`）。屏蔽站点在后端能排除的就让后端排除，回来的结果再过一遍 `Blocklist`。
- **时间范围与限定网站**：模型可以给 `recency`（day / week / month / year）和 `sites`（最多 5 个域名，含子域名；写成网址也认）。先让后端尽量按它过滤：Tavily 用 `time_range` 和 `include_domains`；Exa、Parallel 把要求写进 `objective`（`inWords`）；Parallel、Firecrawl、Keenable 在查询里加 `site:`（`withSites`），Firecrawl 另加 Google 的 `tbs=qdr:*`。回来的结果在 `Run` 里再按同样的条件过一遍：不在限定网站上的去掉，有日期且早于时间范围的去掉，没有日期的留下并标「Published: unknown」。限定网站时向后端多要一倍结果，免得过滤后不够。
- **发布日期**：Tavily 一律要 `include_published_date`，Exa、Parallel 的结果自带；统一成 `YYYY-MM-DD`（`publishedDay`）后给模型，也放进 details。
- **提示词**（`api/agent_setup.go` 的 `webGuide`，子 Agent 同用）：什么时候该搜、什么时候不用搜；多个方面在同一轮里并行搜；查询写成网页的说法，技术和国际话题用英文搜；时效性内容用 `recency` 或在查询里带年份，官方文档用 `sites`；优先一手来源、看日期；重要事实两个来源印证，来源矛盾就说出来；搜不到就换说法，不拿记忆冒充搜到的结果。快/深两种搜索方式现阶段不做（只有 Tavily 有这个区分，管理员在后台统一设）。

## `web_fetch`（`webfetch.go`、`webpage.go`）

- **安全**：地址来自模型输出，所以每一次连接（包括每一跳重定向）都在拨号时检查目标地址是不是公网（`GuardedClient`），不读环境里的代理；屏蔽站点按请求的地址和重定向后的地址各查一次。
- **读取方式**（后台「联网搜索 → 网页读取」，`api/web_fetch.go`，设置 `web_fetch` 和 `web_fetch_jina_key`）：内置读取器不跑 JavaScript，带人机验证的网站常回 403（一次深度研究里 9 次读网页被拒了 4 次），所以可以请 Jina Reader（`r.jina.ai`，`tools/reader.go`）代读。三种模式（`tools.ReaderMode`）：`fallback`（默认）自己读，被拒（401/403/406/429/451/5xx、连接失败或超时，`fetchRefused`）或读不出文字时请 Jina 读一次；`builtin` 只自己读；`jina` 先请 Jina，读不了再自己读。Jina 只得知网址；连到 Jina 也走 `GuardedClient`；`jina` 模式下明显不是公网的地址（IP 字面量、localhost）先拒，不交给 Jina；Jina 返回的最终地址照样查屏蔽站点；Jina 也被人机验证挡住时拿回的「Just a moment…」页按失败处理（`challengePage`），不当作网页内容。填了 Jina 的 Key 就带上，频率上限更高（免 Key 约每分钟 20 次）。后台可以试读一个网址，看是谁读到的、多少字。
- **网页读成正文 Markdown**：先去掉不含正文的元素（脚本、样式、`nav`、`footer`、`select` 等；不去 `form`，有些站把整页包在里面），再用 readability（`codeberg.org/readeck/go-readability`，Firefox 阅读模式的移植）找正文，转成 Markdown（`html-to-markdown`，含表格）。正文太短、明显不是整页的主体时（少于 500 字且不到全页一半）退回整页。图片从正文里去掉、在结果末尾单独列（`htmlImages`，图片代理只放行列出过的地址）；链接的 title、脚注标记和页内锚点链接去掉，非 ASCII 的转义还原成文字（`readableAddress`，只还原 0x80 以上的字节，不会冒出空格、括号、`?`）。readability 认出发布日期时带 `Published:` 行。
- **PDF**：响应是 `application/pdf`，或是 `octet-stream` 但开头是 `%PDF-`，就交给 `doctext`（和附件同一套 pdftotext，带 `[Page n]`），上限 20 MB；扫描件、太长、服务器没装 pdftotext 都明确告诉模型换来源。
- **分段读与查找**：一次最多 `fetchMaxChars`（2 万字）。结果末尾写明读到哪、下一段的 `offset`；`offset` 按字符（rune）计，起点往回对齐到行首、终点往前对齐到行尾。`find` 不按顺序读，而是返回从 `offset` 起含这个词（不分大小写）的段落，最多 8 段，每段注明起点 offset，模型可以从那里接着读。挨得近的命中合进同一段，但一段最长 2000 字（`findPassageMax`）、所有段加起来不超过一次读取的 2 万字；超出的命中只计数，结果里给出下一次查找的 `offset`——常见词不会把整篇长文一次带进来。
- **短期缓存**：同一地址读过的页面在进程内留 10 分钟、最多 32 个（`recentPages`），接着读、查找不再重新抓取，offset 前后一致。网页一律不带 cookie 和凭据，所以缓存不分人。
- 前端（文案在 `chat-core/src/tool-activity.ts` 的 `stepLabel`/`activityHead`，网页的 `ToolActivity.tsx` 和 App 共用）：搜索步骤在查询后面写上时间范围和限定网站（「go 发布 · 最近一周 · go.dev」）；查找显示「在 某站 中查找「词」」，接着读显示「接着读 某站」；收起时的「读了 N 个网页」按不同地址计。
