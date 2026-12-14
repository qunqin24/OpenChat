# 后台 UI/UX 设计规范

适用于 `/admin` 下的页面、导航、设置、表格、卡片、图表、弹层和管理操作。**凡是改变后台外观或操作方式的任务，动手前必须读本文件，完成后按末尾清单验收。** 单独调整文案、图标、间距、动效、加载或错误状态也适用。

只改后台界面时，这一份就是完整的 UI/UX 依据。下文路径相对 `apps/web/src/`。

## 设计目标

让管理员快速判断当前配置、可选操作和修改后果。相同任务使用相同组件、层级和反馈。操作跟随它影响的对象，选择模式后只展示相关设置。先对照同类型页面，再组合现有组件。

## 页面与信息层级

| 场景 | 参考实现 | 布局约定 |
| --- | --- | --- |
| 导航与框架 | `components/shadcn/layout/authenticated-layout.tsx` | 复用 `AuthenticatedLayout`、`AppSidebar`、`Header fixed`、`Main` 和 `SkipToMain`。导航由 `components/shadcn/layout/data/sidebar-data.ts` 的 `useSidebarData()` 提供。保留搜索、配置入口和侧栏行为。 |
| 列表与工具栏 | `features/admin/users/index.tsx` | 标题和说明在起始侧，页面主操作在末端，下方放筛选和数据。容器允许换行，沿用 `gap-4 sm:gap-6`。操作范围按页面、批量、单行分开。 |
| 独立设置页 | `features/admin/web-search/index.tsx` | 标题区后放 `Separator`，表单列沿用 `max-w-2xl`。总开关与说明同一行，联动设置放下方。设置中心的分栏页复用 `features/admin/settings/components/content-section.tsx`。 |
| 模型市场 | `features/admin/models/components/models-grid.tsx`、`model-card.tsx` | 卡片网格按内容容器宽度在 1 至 4 列间变化，使用 `gap-4`。名称、模型 ID、启用状态、能力、数值、来源和设置入口保持相同顺序。能力标签与当前启用状态分别展示。 |
| 侧面设置 | `features/admin/models/components/model-settings-panel.tsx` | 复用 `Sheet`，模型设置用 `w-full sm:max-w-lg`。头部标识对象，正文独立滚动，底部保留提交与取消。分组用 `features/admin/channels/components/panel-section.tsx` 的 `PanelSection` 和分隔线，避免在窄面板里层层套卡片。 |

`Main` 已提供 `px-4 py-6` 和内容宽度约束。固定高度页面用 `fixed`，确需铺满的页面用 `fluid`。优先按 `@container/content` 可用宽度决定布局，检查侧栏开合时的变化。使用 `text-start`、`ms-*`、`me-*`、`ps-*`、`pe-*` 等逻辑方向。

## 视觉基线

- 复用 `components/shadcn/**` 下的布局和 `components/shadcn/ui/` 的组件与变体，遵循 satnaing/shadcn-admin 的结构。偏离上游的地方要用注释说明原因。禁止在后台引用 `--n-*`、`.chat-ui` 或聊天侧控件。
- 外层保留 `.shadcn-scope`。颜色和圆角来自 `styles/shadcn-theme.css`，基础样式来自 `styles/shadcn-base.css` 的 `@layer base`。Tailwind 4 的 `border` 只定义宽度，Radix portal 默认挂在 `<body>` 下，还需要 `[data-slot]` 与 `[data-slot] *` 的默认边框色和字体。避免全局选择器覆盖控件焦点环。
- 表面用 `bg-background`、`bg-card`、`bg-popover`，文字用 `text-foreground`、`text-muted-foreground`。主操作用 `primary`，危险操作用 `destructive`。中性灰保持无色偏。主题和字体沿用现有设置，兼容浅色、深色、系统主题及 Inter、Manrope、系统字体。
- 页面标题 `text-2xl font-bold tracking-tight`，独立设置分区标题 `text-lg font-medium`，面板内分区和字段标签 `text-sm font-medium`，说明 `text-sm text-muted-foreground`，轻量元信息和徽标 `text-xs`。可比数字用 `tabular-nums`。
- 常规 `Button`、`Input`、`SelectTrigger`、`TabsList` 高 `h-9`（36px）。已有小号变体时用 `sm`（通常 `h-8`）。宽度随内容区变化，保持控件原高和默认圆角、内边距、描边及阴影。不要为了突出某个选项单独放大控件。

## 控件与图标

| 操作 | 控件与行为 |
| --- | --- |
| 启用一项能力 | `Switch` 配可点击标签和说明。总开关只负责启停，默认保留其原有配置。 |
| 切换互斥模式 | `Tabs`、`TabsList`、`TabsTrigger`，切换内容时使用 `TabsContent`。模型市场的短视图切换可跟随标题。控制整组配置的切换器独占一行，与配置列等宽。 |
| 从多个值中选一个 | `Select` 配 `SelectValue` 和 `SelectItem`。需要逐项解释时用 `RadioGroup`。允许多个独立选项时用 `Checkbox`。禁用项保留原位并说明原因。 |
| 操作与反馈 | 提交使用默认 `Button`，次要操作用 `outline` 或 `secondary`，行内图标操作用 `ghost`。状态用 `Badge`，重要提示用 `Alert`，删除和重置用 `ConfirmDialog` 明确对象与后果。 |

- **联网搜索**沿用 `features/admin/web-search/search-mode.tsx`。总开关下方的第三方搜索和原生联网各占一半，使用现有 Tabs 高度及滑块。点击、键盘和拖动都能完成切换。切换不丢未保存设置，受限时禁用并给出原因。
- **操作图标**用 `lucide-react`，优先使用控件内置尺寸。仅图标按钮提供翻译后的 `aria-label` 和 `Tooltip`，纯装饰图标标记 `aria-hidden`。选中状态保留对勾或文字，避免只靠颜色。
- **模型与渠道 Logo**用 `components/model-icon.tsx` 的 `ModelIcon`，复用 `@lobehub/icons-static-svg` 的本地资源及主题适配。已知品牌用 `brand`，具体模型用 `subject="model"` 和模型元数据。下拉选项及选中值显示相同的 16px 标志，跟随禁用态。原生联网工具的两种 Responses 用 OpenAI，Claude 和 Gemini 用各自标志，百炼兼容用 Qwen。自动识别和关闭用操作图标。

## 数据、表单与异常

- 后台表单使用 react-hook-form 和 zod。在组件内构建可翻译的 schema，监听值用 `useWatch`，避免 `form.watch()` 返回不稳定的引用影响 React Compiler 优化。用 `FormField`、`FormItem`、`FormLabel`、`FormControl`、`FormDescription`、`FormMessage` 关联字段、提示和错误。
- 保持页面既有的即时保存或明确提交语义。保存中防重复提交，失败时恢复已确认的开关状态或保留表单草稿。`OpenChatError.field` 映射到翻译后的字段错误并调用 `form.setError`，其他错误用 toast 或就地提示。所有用户文字和可访问名称走 `t()`，同步维护 `packages/chat-core/locales/{zh,en}/common.json`，禁止直接展示服务端错误字符串。
- 表格复用 `components/shadcn/data-table/`，服务端筛选与分页，用 `features/admin/admin-table.ts` 的 `createAdminTable` 管理受控状态，`getRowId` 使用记录 ID。列名同时提供给标题和 `meta.title`。普通分页参考 `features/admin/users/`，游标分页参考 `features/admin/usage-logs/` 的 `DataTableCursorPagination`，筛选和页大小变更时清空游标栈。筛选查询保留上一页数据，避免整块闪烁。
- 首次加载用贴合内容的 `Skeleton`，区分无数据、筛选无结果和加载出错。全局导航进度复用根布局的 `AdminProgress`，只在目标为后台路由时渲染。首次进入时后台布局尚未挂载，因此进度条要保留在根布局。局部请求在原操作附近反馈。
- 使用 Radix 现有键盘交互和焦点管理。Dialog 和 Sheet 提供标题与说明，关闭后恢复焦点。保留 `focus-visible`、`aria-invalid` 和禁用样式。遵守 `prefers-reduced-motion`，加载指示器标 `data-motion="essential"`，减少动态效果时用透明度脉动代替位移。

## 改完自检

- [ ] 与同类页面对照，检查标题、字段、按钮、图标基线与分组间距。控件宽度适应布局，尺寸沿用已有变体。
- [ ] 检查浅色和深色、中英文长文本、宽屏和窄屏、侧栏收起和展开。菜单不出屏，长内容可滚动，弹层底部操作可达。
- [ ] 按改动范围检查键盘、触屏、焦点、选中、禁用、等待、空白、失败和重试。配置改动验证保存、刷新回显、取消和切换后的状态。
- [ ] 验证弹层边框、主题和焦点环，检查减少动态效果。运行网页 lint、类型检查和相关测试。以下边界检查应无输出。

```bash
grep -rn -- "--n-\|chat-ui" apps/web/src/features/admin apps/web/src/components/shadcn
```
