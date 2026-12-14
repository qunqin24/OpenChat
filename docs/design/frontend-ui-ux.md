# 前台 UI/UX 设计规范

适用于用户看到的聊天、登录注册、账号状态、个人设置、文件库、任务、插件和对话侧面板。**凡是改变前台外观或操作方式的任务，动手前必须读本文件，完成后按末尾清单验收。** 单独调整文案、图标、间距、动效、加载或错误状态也适用。

只改前台界面时，这一份就是完整的 UI/UX 依据。网页路径相对 `apps/web/src/`，表中省略目录的聊天组件均位于 `components/chat/`。原生 App 遵循相同的交互原则，具体实现见本页「原生 App」。

## 设计目标

让用户把注意力放在问题、回答和下一步操作上。保持正文可读、输入位置稳定、操作靠近对象。常用操作直接可见，低频选项收在原有菜单。先找同场景组件和相邻页面，再决定是否需要新增样式。

## 组件与布局

| 场景 | 复用入口 | 布局与交互 |
| --- | --- | --- |
| 聊天外壳 | `components/chat/ChatShell.tsx`、`Sidebar.tsx`、`ChatPage.tsx` | 桌面侧栏可收起、拖宽，沿用 `SIDEBAR_WIDTH`（默认 245px，220–480px）。窄屏用抽屉。同一页面保持一个 `ChatView` 实例。 |
| 新对话与输入 | `Welcome.tsx`、`Composer.tsx`、`AttachMenu.tsx` | 桌面欢迎页把问候与输入框放在一起，输入列最大 52rem。进入对话后输入框停靠底部。附件、工具和深度研究放在「+」，技能用 `/`。切换状态要保留草稿和焦点。 |
| 消息与回答 | `MessageItem.tsx`、`MarkdownText.tsx`、`ToolActivity.tsx` | 沿用 `.n-column`，桌面最大 860px，左右内边距 24px。用户消息是靠右的浅底气泡，回答靠左展开。思考和工具步骤用次级文字，可展开查看。 |
| 文件、文档、子智能体 | `ChatSidePanels.tsx`、`DocumentPanel.tsx`、`FilePanel.tsx` | 复用侧面板和现有尺寸调整逻辑。窄屏优先保留当前操作，关闭后回到原对话与阅读位置。 |
| 个人设置 | `components/chat/settings/SettingsDialog.tsx`、`Field.tsx`、`components/chat/ToggleSwitch.tsx` | 沿用现有分组、轻量字段和行末开关。字段标签放上方，提示与错误紧邻字段。弹窗按层关闭，Escape 只关闭最上层。 |
| 登录与注册 | `components/auth/AuthShell.tsx`、`AuthField.tsx`、`Ripples.tsx` | 宽屏使用品牌区和表单两栏，窄屏上方品牌、下方表单。使用 `.n-auth` 的填充式输入和焦点环，保留密码显隐、提交中与失败状态。 |
| 文件库、任务与插件 | `LibraryPage.tsx`、`TasksPage.tsx`、`PluginsPage.tsx` | 保持在用户侧导航与内容区内。区分首次空白、筛选无结果、加载失败，按场景给出添加、清除筛选或重试入口。 |

## 颜色、排版和尺寸

- 以 `styles/globals.css` 的导入顺序为准。`chat-theme.css` 定义基础令牌和默认边框色（Tailwind 4 的 `border` 只设置宽度），`chat-typography.css` 管排版，`chat-layout.css` 管布局。功能样式写在对应样式表，同一属性只保留一个维护位置。布局选择器限定在 `.chat-ui`、`.n-auth` 等实际作用域内，使用 `n-` 类名。禁止从 `components/shadcn` 引入组件。
- 页面、次级面、气泡、浮层分别取 `--n-bg`、`--n-panel`、`--n-bubble`、`--n-card`。分隔和投影用 `--n-line`、`--n-ring`、`--n-shadow-card`。背景灰阶保持中性，主操作用 `--n-accent` 和 `--n-accent-fg` 的明暗反转。状态、链接和品牌标志可带语义色。新增令牌同时定义浅色与 `.dark`。
- 网页字体取 `--n-chat-font`。聊天基础文字和用户气泡为 15px、行高 1.625，回答正文 16px、行高 1.75，卡片内正文沿用 15px。标题、正文、辅助信息用现有 `--n-chat-*` 色阶。长文允许换行，代码和表格在自身区域横向滚动。
- 输入框与气泡沿用现有大圆角和 `--n-squircle` 兼容处理。普通 `.n-icon-btn` 为 32px，输入工具栏为 30px，小号为 28px。按压只缩放 `::before` 底色，图标保持原大小。新增控件先对齐所在行，避免撑高整行。

## 图标、菜单与反馈

- 模型选择器用 `components/model-icon.tsx` 的 `ModelIcon`，触发器、选项都显示同一标志，参照 `ModelPicker.tsx` 的 `size-4`。复用项目的 Lobe 静态 SVG 和主题适配。回答头部经 `useModelMarks` 补全已停用模型的名称与图标，满额模型保留并禁用。
- 消息操作栏用 `ActionIcons.tsx` 的 Iconoir 风格，16px、描边 1.5、悬停底圆角 8px。不要在这一排混入 Lucide。仅图标按钮要有翻译后的可访问名称，提示用聊天侧 `Tooltip.tsx`。触屏不能依赖悬停才能发现操作。
- 菜单和危险操作确认分别复用 `components/ui/dropdown-menu.tsx`、`components/ui/alert-dialog.tsx`。Portal 内容沿用 `.n-menu`、`.n-tip` 等专属样式，避免依赖 `.chat-ui` 祖先。`styles/focus.css` 的 `:focus-visible` 要跟随控件轮廓，关闭后焦点回到触发处。
- 设置字段用 `aria-describedby` 关联提示和错误。登录注册手写校验，复用 `packages/chat-core/src/auth-validation.ts`。个人资料和密码表单按 `AuthFieldError.field` 和 `key` 定位并翻译错误。所有可见文字和可访问名称走 `t()`，同步更新 `packages/chat-core/locales/{zh,en}/common.json`。不要直接展示服务端错误字符串。
- 等待反馈放在当前操作附近，保持内容和输入可见。提交时防止重复操作，失败时保留可恢复的输入。生成时可停止，阅读旧消息时不得被新内容强行拉回底部。保持底部跟随、返回底部按钮和历史分页的滚动位置。
- 遵守 `prefers-reduced-motion`，脚本滚动用 `smoothScrollBehavior()`。加载指示器标 `data-motion="essential"`，减少动态效果时使用透明度脉动代替位移。流式淡入复用 `useArrivalFade` 的可回收遮罩，回复零件按位置使用 `r<n>` 键。禁止常驻逐字元素或动画。工具结果链接经 `isHttpUrl` 校验。

## 窄屏与原生 App

网页沿用 `useIsMobile` 的 768px 分界。窄屏正文左右内边距 14px，欢迎建议在输入框上方横向滚动。根容器负责顶部与两侧安全区，输入框和侧栏各自处理底部。保留现有的缩放限制，WebKit 禁用会导致消息空白的 `content-visibility`。检查软键盘弹出后能否看到输入框、发送键和表单错误。

原生 App 复用 `apps/mobile/src/theme/tokens.ts`、`useColors()` 和 `apps/mobile/src/components/chat/` 中的同类组件。使用原生布局、触摸、返回和安全区机制，网页的 CSS 尺寸仅用于理解视觉层级。流式文字用 `apps/mobile/src/components/chat/ArrivalFade.tsx`。跨端共享消息语义、翻译和纯逻辑，平台组件留在各自应用。

## 改完自检

- [ ] 对照同一场景现有界面，组件、字号、图标、间距和主次操作一致，未引入另一套组件或独立配色。
- [ ] 检查浅色和深色、桌面和窄屏、中英文长文本。无意外横向滚动、裁切、跳位或被遮挡的操作。
- [ ] 验证改动涉及的默认、悬停、键盘焦点、选中、禁用、等待、空白、成功和失败状态。触屏可完成同样操作。
- [ ] 涉及聊天时检查草稿、生成、停止、向上阅读和返回底部。涉及弹层时检查焦点和逐层关闭。验证减少动态效果。
- [ ] 运行受影响应用的 lint、类型检查和相关测试。网页可用以下命令检查边界，预期无输出。

```bash
grep -rn "components/shadcn" apps/web/src/components/chat apps/web/src/components/auth
```
