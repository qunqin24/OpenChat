# 文件存储、上传与运维

附件与头像的存储驱动、上传写一次与审核收据、附件清理、版本检查、日志、服务端自带前端。

## 存储驱动与签名地址

- 附件存储在 后台 → 文件存储 里配置（`/admin/storage`，存于 `app_settings`，运行时生效，不用重启，也没有任何存储相关的环境变量）。驱动是本地磁盘或 S3 兼容存储；`storage.Switch` 把新上传交给当前驱动，读取则先看本地磁盘有没有、再找 S3，所以切换驱动不会让旧文件失联。本地驱动由我们自己的 API 签发 HMAC 签名的读写地址 `/api/v1/files/content/{key}`，签名密钥在首次启动时自动生成并存进 `app_settings`（`storage_signing_key`，不经任何 API 暴露）；S3 密钥只写不读。库里的设置应用失败时回退到本地 `./data`，不拒绝启动。

## 每人的存储上限

- 每个人上传的文件（发了没发、在哪个对话里都算，因为都存着）加起来不能超过上限（`internal/api/storage_quota.go`）。默认 5 GiB，存在 `app_settings` 的 `storage_quota`（字节），后台「文件存储」页最上面改（`/admin/storage/quota`）；某个人单独的上限是 `users.storage_quota_bytes`（NULL 表示用默认），后台「用户」编辑对话框里改，`UpdateUserRequest.storageQuotaBytes = -1` 恢复默认。调低不删任何文件。
- 检查两次，都在 `LockUserStorage`（按用户的 advisory xact lock）之下数（`roomFor`）：申请上传时（`CreateUpload`，和建附件行同一事务，同时上传的几个文件不会挤进只够一个的空间），以及消息认领时（`admitAttachments`）——**上传声明的大小就是它能存的上限**，所以申请时预留的配额盖得住实际存下的大小：本地驱动的 `PUT /files/content/{key}` 按行里的 `size_bytes` 截断（`files_local.go`，`Content-Length` 超了或读到超出都是 413 `file_too_large`；另有按类型的上限 `uploadable`，取较小的），S3 的预签名 PUT 把 `Content-Length` 签进地址（`storage/s3.go` 的 `PresignPut`），桶拒绝别的长度。认领时（`admitAttachments`）仍按存储里的实际大小再算一次，不同就改写 `size_bytes`（`SetAttachmentSize`，只改还没被认领的）再数一次，但这只是兜底。超出是 413 `storage_quota_exceeded`。
- 设置「数据」页最上面显示用量（`GET /me/storage`，按图片/PDF/文档/文本分类，颜色同文件角标），满 90% 提示快满、满了提示删文件，「管理文件」去文件库；后台用户列表多一列「存储」（本页用户的用量一次查出，`UsersStorageUsed`）。前端上传被拒时卡片写「空间已满」并提示一次，上传成功、删文件、删全部对话后重新取用量（`queryKeys.storage`）。

## 上传的文件写一次

- **上传的文件写一次**：审核读的图片和模型读的图片必须是同一份字节，而上传是「PUT 到签名地址 → 消息按 id 认领」两步，审核读文件发生在中间。两个驱动各用一招，缺一不可：①本地驱动的 `PUT /files/content/{key}` 用 `Local.PutNew`（硬链接提交，名字被占就失败，竞争的写入者只有一个赢），对象一旦写成，再 PUT 一律 409 `already_uploaded`（认领之后仍是 409 `already_attached`）；要换文件就重新申请一个上传。②S3 的预签名 PUT 拒绝不了第二次写入，认领之后 15 分钟内仍然有效，所以**审核留下收据**：`CreateMessage` 里 `checkedImages` 把审核实际读到并交给审核服务的那几份字节算 SHA-256，写进用户消息的 `AttachmentPart.SHA256`（`messages.parts` 的 JSON，不用迁移；不是读两次，所以「审了」和「记了」之间没有缝）。`agent.attachmentResolver` 每次把文件读进请求前都比对，对不上就不发这个文件，换成一行「[Attachment … was not included: the file changed after it was checked.]」，运行照常。改写问题会把旧提问的附件引用连同摘要一起带到新问题上。没有读过图片的情况（审核关着、`model` 模式只审文字、管理员豁免、PDF）不记摘要，也就没有可比的东西——收据只担保「审过的就是发的」。新增读用户上传文件的地方，如果会把它发给模型，必须走这条解析（`attachmentResolver`），别自己 `Read` 了就发。

- **文本文件**：笔记、Markdown、CSV、代码等，单个不超过 256 KiB，一律以 `text/plain` 存（浏览器给文本文件的类型很乱，`.ts` 是 `video/mp2t`、`.md` 常常没有，所以前端按扩展名认，`TEXT_EXTENSIONS`/`TEXT_NAMES`，`chat-core/src/attachments.ts`）。它不是模型的「输入模态」：解析时（`attachmentResolver`）读出字节、确认是 UTF-8 文本（`llm.FileText`，去掉 BOM、不能有 NUL），换成一段文字 `<file name="…">…</file>`（`llm.FileBlock`）接在用户消息里，所以任何模型都能收（`modelTakes`）；不是文本就换成「…was not included: it is not UTF-8 text」。审核把它当用户的字：发送和改写时 `attachmentTexts` 读出文件、按发给模型的样子拼进待审文字（和消息一起审、一起记违规），读到的字节同样记 SHA-256 收据，之后被改写过的文件不发。估算按大小（`AttachmentPart.Size`，约 3 字节一个 token），不按图片的固定 1500。

  **长文件按需读取**：整篇放进消息的文件之后每一轮都要再付一次。超过 16 KB（`llm.InlineTextBytes`）的文本文件，在请求的模型能调工具时（`CallsTools`）只发一张概览卡（`agent.fileCard` → `llm.FileCard`：`<file name id lines size partial="true">`，带行号的前 40 行、不超过 4 KB，Markdown 再列出代码块外的标题和行号；整张卡不超过 `llm.FileCardBytes`），同时提供两个工具（`agent/files.go`）：`file_read`（按行号读，一次最多 2000 行或 48 KB，结果说从哪行接着读；一行自己就超过一次读得下的长度时——压缩过的 JSON、HTML——结果说读到第几个字符，用同一个 `start_line` 加 `offset`（跳过该行的前多少个字符）分段续读）和 `file_search`（一个或全部文件，最多 30 处、每处前后两行，grep 的格式；比较时忽略大小写、空白、换行和连字符并做 NFKC，因为 PDF 的文字按版面换行，中文短语常被拆在两行、跨行的连字符会被 pdftotext 去掉——整个文件折叠成一个串去找，再换算回所在的行，一处命中可以跨两行）；命中的行很长时，片段围绕命中处取 `fileLineChars`（2000）个字符，前面标出字符范围和对应的 `file_read` offset。凡是把多行摆在一起展示的地方（概览卡开头的行、搜索的上下文行）超过 `fileLineChars` 的行都被截断并注明「file_read reads on with offset」，完整内容靠 `file_read` 的 `offset` 取。模型能调工具时这两个工具始终提供，不管对话里有没有这样的文件（工具列表要是在第一次上传长文件时才变，之前回答的前缀就变了，Claude 的思考块失效、缓存也断），系统提示词也始终有「Long files」一段；文件够不够长，文本文件按大小、Word/Excel/PDF 按发送时记下的 `TextSize` 算，超过 `llm.InlineTextBytes` 就发卡片；能读的只有本对话里用户自己、未被拒绝（`status <> 'blocked'`）的消息里的文本文件（`ListConversationTextFileMessages`，压缩之后也能读），按卡上的 id 或唯一的文件名指定；读取经 `attachmentResolver.one`，按所有者查、核对 SHA-256 收据，一个 run 内读过的行存在 `Scope.State`。文件的字在发送时已经整篇审过，读取不再审。估算时长文件按卡算（约 `FileCardBytes/3`）；模型不能调工具时照旧整篇发，估算偏低由 `context_too_long` 的恢复兜底。子智能体的对话里没有用户附件，所以不会有这两个工具。本地驱动直接展示时带 `charset=utf-8`。库里多一个「文本」筛选。

- **Word、Excel、PDF 读成文字**（`internal/doctext`）：没有模型能直接读 Word 和 Excel，PDF 整篇发又是每页文字加图片、每轮都付一次，所以服务器把它们读成文字，原件照常上传、保留，文件库下载的还是原件。
  - **格式**：Word（`.docx`，Go 自己解析 `word/document.xml`）转成 Markdown，保留标题（样式的大纲级别或名字 `heading N`）、列表、表格，丢掉图片、页眉页脚、批注和删除的修订；Excel（`.xlsx`，excelize）每个工作表一段 `## Sheet: 名字`，空一行后是 CSV，没有行的表写 `(empty)`，单元格取显示的值、公式取上次算出的结果；`## Sheet: ` 标题和 `(empty)` 都**独占一行、不加引号**，所以第一个单元格长得像它们的行一律给那个单元格加引号（`doctext/xlsx.go` 的 `writeRow`），以「行首是标题」就一定是结构、不会是单元格；前端 `chat-core/src/workbook.ts` 的 `parseWorkbook` 只从原始行认标题和 `(empty)`（表名就是该行 `## Sheet: ` 之后的全部，可含逗号），不从解析后的 CSV 里认，带引号的单元格因此永远是单元格；PDF 用 poppler 的 `pdftotext`（单独的进程，30 秒超时、限制输出、最多 4 个并发、不带服务器的环境变量），每页前面一行 `[Page n]`，几乎没有文字的算扫描件（`Scanned`）。文字超过 2 MiB（`doctext.MaxTextBytes`）的不发，发送时 413 `attachment_text_too_long`；读不出来的 400 `attachment_unreadable`。老格式 `.doc`、`.xls` 不支持。
  - **不另存文字**：文字随时从原件读，按「类型 + 原件 SHA-256」缓存在内存里（最多 64 MiB 文字，LRU）。所以没有迁移、清理逻辑不用改，收据仍然是原件的摘要：同样的字节读出同样的文字，审过的就是发的。
  - **发送时**（`admitAttachments` → `readDocuments`）：读原件、记收据、读出文字；文字随消息一起审（`attachmentTexts` 里接在文本文件前面，补上了 PDF 内容从前不审的漏洞），文字长度和页数记在 `AttachmentPart.TextSize`/`Pages`（`inputPartsChecked`，存进 `messages.parts` 的 JSON），估算、发卡片还是整篇和 PDF 要不要发原件都看它。服务器没装 `pdftotext` 时，PDF 只发给能读 PDF 的模型，和以前一样；读不出文字的 PDF 对能读 PDF 的模型照样整篇发。
  - **发给模型时**（`attachmentResolver.one`）：Word、Excel 一律是文字；PDF 在模型能读 PDF 且不超过 20 页（`llm.NativePDFPages`）时整篇发原件，否则发文字，扫描件对能读 PDF 的模型发原件、对其他模型附一行说明。文字和文本文件走同一条路：16 KB 以内整篇放，更长的给概览卡加 `file_read`/`file_search`（卡上说明 PDF 的页标记）；工具读文档总是读文字（`asText`）。
  - **前端**：Word、Excel 对任何模型都能附（`kind: 'document'`，单个 20 MB）；PDF 在模型能读或服务器能读文字（`ChatModel.pdfAsText`）时能附。点开 Word、Excel 在侧边面板里看服务器读出的文字（`GET /files/{id}/text`，只认调用者自己的文件），下载是原件。
  - **部署**：运行镜像从 distroless 换成 `alpine:3.22`，装 `ca-certificates`、`poppler-utils` 和 `poppler-data`（没有它，用标准字符映射的中日韩 PDF 读不出字），压缩后下载约 40 MB（Debian slim 约 70 MB，原来的 distroless 约 20 MB）；新增的系统层只在首次拉取时下载，升级时只拉程序那一层。仍以 uid 65532 运行，旧数据卷不用改权限。本地开发要 `brew install poppler`（没有就只是 PDF 读不出文字）。

## 附件行消失时的清理

- 删除附件行时先收集 `storage_key`。改写、重新生成、文件库删除、账号删除和定期清理都在删除行的同一事务里把文件键写入 `pending_file_deletions`。入队失败会回滚整个批次。提交后唤醒后台执行器，进程重启时继续处理未完成的记录。
- 定期清理默认删除创建超过 24 小时的临时对话、软删除超过 30 天的对话和超过 24 小时仍未认领的上传。每批最多删除 200 条对话或上传记录（`internal/api/cleanup.go`、`queries/cleanup.sql`）。本地孤立文件扫描只处理 `uploads/` 下没有附件行、也没有待删除记录的过期文件。数据目录必须和数据库配套。
- 删除队列记录入队时本地绝对目录和 S3 端点、区域、桶名的指纹，不含密钥。切换默认写入驱动或轮换凭证不会改变指纹。执行器只在原位置匹配时删除，失败后持续重试，重试间隔最长 6 小时。永久迁移目录或桶前应先清空待删队列。位置已变时可恢复原配置以继续处理。旧版本中没有位置记录的队列项会保留，需要核对原存储后处理，避免删除新位置的同名文件。

## 库（`/library`）

- 库列出用户在对话里发过的所有文件（`GET /files`，`ListLibraryFiles`），按上传时间倒序，可按图片/PDF 筛选、按文件名搜索（ILIKE，`likeEscaper` 转义）。范围写在查询里：文件和对话都必须是本人的，对话没有软删除、不是临时对话；范围外的文件下载/删除都是 404。
- 下载走 `GET /files/{id}/download` 拿一个 5 分钟的签名地址，响应是 `Content-Disposition: attachment`：S3 用预签名的 `ResponseContentDisposition`，本地驱动在签名地址后加 `download=1`（不在签名里：它只改变已能读取的文件以何种方式提供）。
- 删除（`DELETE /files/{id}`）按「附件行消失」的规矩：`DELETE ... RETURNING storage_key` → 同事务记录待删除文件 → 提交后唤醒执行器 → 给该对话发 `transcript_changed`。消息本身不改：`parts` 里仍有这个 `AttachmentPart`，`attachmentsFor` 找不到对应行时就作为 `removedAttachments` 返回，前端显示「文件已删除」；模型那边由 `attachmentResolver` 换成「文件已不可用」的说明。改写问题时文件随问题移动（`MoveAttachments`），所以「parts 里有、消息上没有行」就等于被删。

## 头像

- 头像：上传由 后台 → 系统 的「允许上传头像」控制（`app_settings.avatar_uploads`，默认关；关时 `PUT /me/avatar` 返回 403 `avatar_uploads_off`，前端从 `ChatFeatures.avatarUploads` 读，按钮显示「暂不可用」；移除头像始终可以）。用户上传图片本身（`PUT /me/avatar`，png/jpeg/webp，≤1 MiB），服务端解码、取中心正方形、缩到 256 px、重新编码成 PNG 再存，所以文件里夹带的东西不会被保留；对象在 `avatars/<用户>/<uuid>.png`，库里只存 key（`users.avatar_key`），读取用的是附件同一套签名读取地址，`avatarURL` 对同一个 key 在有效期过半前复用同一个地址。`files_local.go` 对 `avatars/` 前缀的 key 查 `users` 而不是 `attachments`，且只允许读；被替换或移除的图片文件立即删，行不再指向它后旧地址也就不再被服务。孤儿清扫只看 `uploads/`，不要把头像放进去。

## 版本与检查更新

- 版本与检查更新（`api/version.go`，后台 → 系统 →「常规」第一行）：当前版本在编译时写进二进制（`config.buildVersion`，Dockerfile 用 `-ldflags -X` 从构建参数 `APP_VERSION` 写入，发版流程从 tag 传；本地构建是 `dev`，`dev` 不和发布版比较）。**不要再让环境变量决定版本**：以前是镜像里的 `ENV APP_VERSION`，而 1Panel、Portainer 这类面板「升级容器」时会把旧容器的环境变量原样带到新容器，旧镜像的 `APP_VERSION` 盖住新镜像的，升级后的服务一直报旧版本号（v1.1.3 及之前）。最新版本由**服务端**问 GitHub 的 `releases/latest`（不含草稿和预发布），结果在进程里缓存：打开页面时超过 6 小时才再问（`GET /admin/version`），「检查更新」按钮立即问（`POST /admin/version/check`），两次真正的请求至少隔 1 分钟；问失败不报错，带 `checkError` 返回已知的结果。没有管理员打开这一页就从不对外请求。仓库地址是 `releasesLatestURL` 常量，fork 了要改它。

## 日志与请求编号

- 仅当后台「系统 → 数据」设置 `auditLogRetentionDays` 为 1 到 3650 天时，清理任务才按创建时间删除过期的插件调用（`plugin_calls`）和浏览器操作（`browser_actions`）日志。默认值 0 关闭这项清理。设置读取失败或值无效时也会保留记录。此选项不改变内容审核日志、工具确认记录和请求轨迹的保留期限。

- 日志：`logging.WithFields`/`Annotate` 把请求编号、用户等放进上下文，所有带 ctx 的 `slog.*Context` 行都会自动带上（`auth.Require` 标 `user_id`，请求日志补 `conversation_id`）；后台运行没有请求上下文，用 `ex.logger()`，它带 run、对话、用户、模型、渠道。响应头 `X-Request-Id` 是请求编号（`httpx.RequestID` 生成：12 位小写 base32 随机串，不含主机名，也不采用客户端送来的 `X-Request-Id`——chi 自带的两样都做，所以没用它），前端在发送失败的提示里显示它，回答失败的提示显示 run id 前 8 位（`ErrorId`），用户反馈时报这个编号。`LOG_FILE` 设了就把同样的 JSON 日志写一份到文件、按大小轮转（镜像默认 `/app/data/logs/openchat.log`，在数据卷上，换容器也不丢）。新写的日志行尽量带 ctx，别丢掉这些字段。

## 服务端自带前端

- 服务端自带前端：`make build` 先建 web（vite 同时预压缩出 `.br`/`.gz`），再拷进 `internal/webui/dist` 嵌入二进制，一个进程、一个源。`/assets/*` 带 `immutable` 长缓存，`index.html` 是 `no-cache`；缺失的 `/assets/x.js` 是真 404，不回落到 index.html。开发仍走 `make web`。
- 没跑过 web 构建时 `webui/dist` 里只有 `.gitkeep`，服务端只提供 API，`/` 返回一行纯文本说明；该目录除 `.gitkeep` 外都被 gitignore，不要提交。

## 升级后提示刷新（`webui.BuildID`、`X-OpenChat-Build`、`lib/build-check.ts`）

服务端在每个响应里带 `X-OpenChat-Build`：嵌进二进制的前端 `index.html` 的 SHA-256 前 12 位。`index.html` 列出了所有带哈希的资源名，所以只有前端真的变了它才变——重启、只改服务端都不变；没有嵌前端（开发时 Vite 提供页面）就不带。前端所有请求都经过 `appFetch`，它调 `noteBuild`：记住第一次看到的值，之后看到不同的值就通过 `onBuildChange` 弹一次不会自动消失的提示类通知（`toast.info`，和其他通知同一套带图标的彩色样式）「服务端已更新，请刷新页面」，带「刷新」按钮，按钮在 `toast.css` 里画成跟随通知颜色的描边小按钮（`main.tsx`）。镜像升级、服务重启后，事件流的自动重连通常是第一个发现的请求。和 Open WebUI 不同：它在 WebSocket 重连后比对版本号和部署 ID，不同就直接强制刷新页面；这里只提示，免得丢掉输入框里写了一半的消息。新增不经 `appFetch` 的网络请求时，也要调 `noteBuild`。

旧页面按需加载的代码分块（路由、Word/PDF 视图、设置页的标签等，文件名带内容哈希）升级后服务器上已经没有了。加载失败（`isChunkLoadError`，各浏览器措辞不同；断网也是同一个错误，所以提示语只说「没能加载，可能是服务端已更新」）时不进路由的错误页：`vite:preloadError` 和 `ChunkBoundary`/`RouteError`（`components/StaleChunk.tsx`）都调 `notePieceMissing`，弹同一个带「刷新」按钮的提示（已经提示过升级就不再弹）；`React.lazy` 的部分包在 `ChunkBoundary` 里，原地显示一句话，页面其余部分和输入框里的草稿不动；路由的分块失败由 `defaultErrorComponent` 显示同样的话和刷新入口。别的错误照旧交给路由自己的错误页。同样不自动刷新。新增 `React.lazy` 的地方照此包一层。


## 模型目录（models.dev）的更新

模型的名称、上下文长度、价格、能力等元数据来自 models.dev（`internal/catalog`），存成本地快照，市场卡片和模型设置只读快照，不实时请求。快照超过一天（`catalog.StaleAfter`）才更新：启动时查一次，之后每小时查一次（`StartCatalogRefresh`，`catalogCheckEvery`），过期才去拉，请求带 ETag，没变时 models.dev 只回 304。以前只在启动时查，服务不重启快照就一直不更新。拉取失败不影响服务，快照保持原样，原因记在设置项 `catalog_state`（`app_settings` 里的一条 JSON，不是表的列）的 `lastError` 字段，下一次检查重试。

models.dev 漏掉的模型（如 OpenAI 的 `chat-latest`：它只以别的写法收在中转和 Azure 下，`openai` 下没有）补在 `internal/catalog/supplement.json`，格式照抄 models.dev，数字取自厂商自己的模型页。每次刷新写快照前并进去（`withSupplement`），只补上游在同一厂商下没有的 id，上游收录后以上游为准，届时删掉补充条目。快照状态记下补充文件的哈希（`catalog_state.supplement`），对不上就算过期、并且不带 ETag 重拉，所以新版本上线后启动时就会补上，不用等一天。

模型市场标题行右侧（和渠道、用户页的主按钮同一位置）是一行简短状态加「刷新目录」按钮（`catalog-status-line.tsx`）：平时只写「目录更新于 …」，过期、从未获取、刷新失败时换成对应的话并变色；失败原因和「来自 models.dev、每天自动更新」放在悬停提示里，不占页面。按钮立即拉一次（`POST /admin/catalog`，不看是否过期）。这两样在 `478c312`（模型覆盖设置）里被一起删掉过，接口留着、前端没有入口，之后恢复。

模型设置的「恢复默认」删掉这个模型的整行覆盖（`DELETE /admin/models/{id}/settings` → `DeleteModelOverride`）：类型、推理、工具、输入模态、上下文/输入/输出长度回到快照里的值（models.dev 没有这个模型时按 id 推断：含 `rerank`/`embed` 的是重排/嵌入，其余是文本，工具开），**同时**清掉 models.dev 里没有的管理员设置——「向普通用户开放」回到开、容量上限和统计周期清空、管理员豁免关闭。已花费的统计不受影响（`usage_logs` 不动）。
