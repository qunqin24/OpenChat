# 手机 App（`apps/mobile`）

Expo（React Native）写的原生 App，先做 Android，以后 iOS 用同一套代码。目前有登录（密码、通行密钥）、注册、待审批和停用页，以及聊天核心、附件、写作块、定时任务和子智能体：对话列表（抽屉）、聊天页、事件流、发送/停止/重新回答/改写、被拒消息的修改、模型的提问、Markdown、GenUI 界面块、HTML 预览、时间间隔和撤销压缩。设置与记忆、发布和更新陆续加入。

## 结构

- `app.config.ts`：构建期设置，全部来自环境变量，fork 不用改文件：
  - `APP_VERSION`：版本号（tag 去掉 `v`），`versionCode` 由它算出、始终递增（正式版排在它的 rc 之后）。
  - `APP_VARIANT=development`：开发版，包名加 `.dev`，允许明文 HTTP（连模拟器宿主机的 `http://10.0.2.2:8080`）。
  - `APP_ID`：Android 包名，默认 `org.qunqin.openchat`。
  - `EXPO_PUBLIC_SERVER_URL`、`EXPO_PUBLIC_RELEASES_REPO`：连哪台服务器、从哪个仓库的 Release 检查更新。
- `src/app/`：Expo Router 页面。根布局按会话状态用 `Stack.Protected` 决定哪些页面存在：已登录是 `(app)`，未登录是 `login`/`register`，被停用是 `disabled`。`(app)` 是一个页面栈：最底下是 `(chat)`（聊天页和它的侧栏抽屉），设置和定时任务是叠在上面的页面，从右边滑入（`ios_from_right`）。侧栏在它们底下保持打开，返回时页面滑出，回到侧栏；不要把它们放回抽屉里做平级页面，抽屉切换页面没有转场。从别处去聊天页一律用 `lib/show-chat.ts` 的 `showChat`：先关掉叠在上面的页面，再改聊天页的地址，带上 `n`，聊天页据此收起侧栏。不要合成一次 `router.dismissTo`，聊天页已经在某个对话上时，它不会换过去。登录、登出只改会话，不自己导航。
- `src/lib/`：
  - `token.ts`：会话 token 存在 SecureStore（Android Keystore），内存里留一份给请求中间件。
  - `api.ts`：`@openchat/api-client`，中间件加 `Authorization: Bearer` 和 `Accept-Language`；带 token 的请求遇到 401 就当会话已失效。
  - `session.ts`：会话查询（`GET /auth/session`，顺带续期）、登录、注册、通行密钥、登出。登录类请求带 `X-OpenChat-Client: app`，服务器才会在响应体里给 token（见 [认证](design/auth.md) 的「App 的会话」）。换人时 `queryClient.clear()`。
  - `i18n.ts`：用 chat-core 的同一份 `locales`，App 专有的文字放在 `mobile.*` 下；语言跟随系统。
- `src/theme/tokens.ts`：从网页版 `chat-theme.css`、`auth.css` 移植的颜色，跟随系统深浅色。
- 共用逻辑在 `packages/chat-core`（不依赖 React 和 DOM），网页版和 App 都从那里引用，不复制。聊天这块共用的有：事件跟随循环（`conversation-follow.ts`）、发送的缓存动作和错误文案（`send.ts`）、工具步骤的文案（`tool-activity.ts`）、图表的几何（`genui/chart-geometry.ts`）、界面块的解析（`genui/parse.ts`、`resolve.ts`、`choices.ts`）、页面规则（`chat-view.ts`）、转录（`transcript.ts`、`run-state.ts`）、流式文字的扫入与淡入（`arrival.ts`）。
- 聊天页（`src/app/(app)/(chat)/index.tsx` + `components/chat/ChatView.tsx`）：只有一个，地址是 `?id=`（对话）和 `?n=`（要新对话），按 `chat-view.ts` 决定重开还是保留；转录是倒置的 `FlatList`，停在底部时自然跟随，往上翻时才用 `maintainVisibleContentPosition` 稳住位置；内容区 `flexGrow: 1` + `justifyContent: 'flex-end'`（倒置后就是顶上），所以短对话从顶上往下排，不贴着输入框。
- 事件流（`hooks/events.ts`）用 `expo/fetch`（RN 自带的 fetch 不能边收边读），带 Bearer 和 `Accept-Encoding: identity`；App 退到后台就断开，回到前台重连（从新快照开始）。
- Markdown（`components/chat/Markdown.tsx`）：`marked` 的词法分析出块，每块按源文本 memo，流式时只有最后一块重画；文字和网页一样一到就排版、每批按此前的出字速度分段扫入、停顿后到的一大段最多 2.5 秒流完（`ArrivalFade.tsx` 的 `FadingText`，分段和曲线是 chat-core 的 `arrival.ts`；同一条回复的各块共用扫入进度 `SharedPacing`，按顺序出现）：每个文字块用 `onTextLayout` 拿到排好的行，在每段所在的行上盖页面底色的浮层，到点前不透明，到点后 0.2 秒内变透明；RN 只给行的位置和内容、不给单个字的位置，所以一行里本批开始或结束的地方按字数比例估算。第一次渲染之后才出现的块是新到的，整块淡入，代码块、表格这些不是文字的块用一次整体淡入（`FadeIn`）。不给每个字建元素，浮层只有还没揭开和正在淡入的那几行。减少动态效果、App 在后台时不淡入。

## 本地运行

需要 Android Studio（带 JDK 和 SDK）和一个模拟器（API 28 以上）。

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ANDROID_HOME=~/Library/Android/sdk
cd apps/mobile
APP_VARIANT=development EXPO_PUBLIC_SERVER_URL=http://10.0.2.2:8080 npx expo prebuild -p android --clean
APP_VARIANT=development EXPO_PUBLIC_SERVER_URL=http://10.0.2.2:8080 npx expo run:android
```

`android/` 是生成的，不进版本库；改了 `app.config.ts` 或原生依赖要重新 `prebuild`。只改 JS 时 Metro 热更新即可。

检查：`pnpm --filter @openchat/mobile typecheck`、`pnpm --filter @openchat/mobile lint`。

## 通行密钥

走 Android Credential Manager（`react-native-passkey`，最低 API 28）。要在 App 里用某个站点的通行密钥：

1. 后台「身份验证」→ 通行密钥里把依赖方 ID 固定为站点域名，并在「Android 应用」里登记包名和签名证书的 SHA-256 指纹（正式版、开发版各一行）。
2. 服务器据此提供 `/.well-known/assetlinks.json`，并接受 `android:apk-key-hash:` 来源的断言。

只能对 https 的正式域名测试；模拟器要登录 Google 账号，或者用真机。

## GenUI 与预览

- 回答是 Markdown 加 JSX（格式、编译和运行见[聊天页与数据约定](design/frontend-chat.md)的「智能 UI 的格式与运行」）：`components/chat/AnswerText.tsx` 用 chat-core 的 `compileAnswer` 和 `AnswerRuntime`，和网页同一套；过程折叠块里的过渡句也走它。`genui/GenUIBlock.tsx` 把目录里的组件画成原生控件（控件在 `genui/controls.tsx`，`svg` 在 `genui/Drawing.tsx`，用 `react-native-svg`），旧的 `openchat-ui` 块照常显示。图表（`genui/Chart.tsx`）的刻度、路径和扇形与网页共用 `chat-core/src/genui/chart-geometry.ts`，点一下柱、点或扇形在下方显示数值。
- 窄屏排版照网页的手机样式：Grid 一列，全是 Stat 时两列；Row 换行；横排的 Box 里有两个以上控件时也换行。Stat 里带长数字的值缩小到一行，不从中间折开。
- 文字和数字在对话里只显示值，点开在底部面板（`Sheet`）里输入。直接放 `TextInput` 不行：Android 在倒置列表里把它滚到“列表正着放时该在的位置”，输第一个字就把它甩出屏幕。
- 滑块左右拖是改值，上下划仍是滚对话（`controls.tsx` 的手势）。对话是倒置列表、贴着底部，操作控件后它下面多出或少了内容会把控件推走，所以 `AnswerText` 量触点前后的位置，经 `KeepInPlace` 把差值还给列表。
- 图片：地址经服务器代理（`/conversations/{id}/images`），描述经 `/images/search` 找图，都带 Bearer；点开全屏查看。
- Choices 只有最后一条回答能发，发出去就是下一条消息（`ChatView` 的 `handlePick`），之后卡片标出选的是哪个。
- HTML 代码块可以「预览」（`PagePreview.tsx`）：独立 WebView，允许脚本，但页面不能跳转——网页链接交给系统浏览器，其他一律拒绝；没写 viewport 的页面补上手机宽度。
- Mermaid 代码块点「图表」全屏画出来（`MermaidPreview.tsx`），设置同网页（`securityLevel: 'strict'`，深色用 `dark`、浅色用 `neutral`），页面允许放大（`maximum-scale=6`）；画不出来就提示并留着源码。Mermaid 打进 App 而不是从 CDN 加载（不连第三方）：`mermaid` 的版本和网页锁成同一个，安装依赖时 `scripts/vendor-mermaid.mjs`（`postinstall`）把 `mermaid.min.js` 写成 `src/vendor/mermaid.gen.js`（不进版本库，约 3.5 MB），预览时内联进页面的 `<script>`——改用「页面加载前注入」时这么大的脚本让 WebView 渲染进程直接崩了。脚本里如果出现 `<script`/`</script` 就无法内联，生成时会直接报错。

## 附件与分享进 App

- 「+」菜单（`AttachMenu.tsx`）是一张四周留空、四角都圆的浮动卡片（`Sheet` 的 `floating`），上面一组是拍照、照片、本地文件，模型看不了图片时前两个变灰；下面是文件库、引用其他对话、技能、深度研究、浏览器和联网（按服务器开了什么显示）；前三个（说明只读给屏幕阅读器），点进去在同一张卡片里换成列表。照片走系统的照片选择器（不要媒体权限），拍照调系统相机（不申请相机权限），文件走系统文件选择器；文件库的文件下载后重新上传（和网页一样），一条消息最多引用 5 个对话。
- 输入框里还能带上这些，都显示成附件栏里的小标签或缩略图，可以去掉，发送失败时还回来，换账号时清空：
  - 技能：输入 `/` 时列表出现在框内（`SkillList.tsx`），边打边筛；中文键盘打出的全角 `／` 也算（chat-core 的 `mentionAt`，网页同样）。
  - 深度研究：计划卡片（`ResearchPlanCard.tsx`）倒数一分钟自动开始；App 切到后台时倒数走完不会自己开始。点「编辑」后，输入框里写的是对计划的修改意见，不是新消息。
  - 「拿来改」的图片（`lib/picture-refs.ts`）和从回答里引用的一段话（`AskSheet.tsx`）。React Native 不能往选字菜单里加项，所以回答下面有个「引用提问」按钮，打开整页选字。选字页用的是不弹键盘的可编辑输入框：Android 的只读输入框选不了字。
  - 放在正文前面的顺序和网页一样，都用 chat-core 的 `skillMessage`、`imageRefMessage`、`quoteMessage`。
- 语音输入（`hooks/dictation.ts`、`DictationBar.tsx`、`lib/voice.ts`）：服务器开了才有麦克风。用 `expo-audio` 录成 AAC（16 kHz 单声道），发到 `/transcriptions`，文字插到光标处，不会自动发送。切走 App 或麦克风被占用时，按已录到的结束。麦克风权限写在 `app.config.ts`：图片选择器和 `expo-audio` 要给同一句说明，前者写 `false` 会把整个 App 的麦克风权限去掉。
- 临时对话：新对话页右上角的开关，打开后变实心；对话里标题的位置换成「临时聊天」标签，点它退出。首条消息被拒、对话被撤掉时，临时状态会还原，免得重发时变成普通对话。
- 回答里的表格（`Markdown.tsx` 的 `Table`）和代码块用同一套外框：顶上一条标题栏，写着「表格 · N 列 · M 行」，右边是带文字的「复制」按钮，点了变成「已复制」，复制的是这张表的 Markdown 原文。单元格不能跨格选中，这是把表格拿走的办法。列宽先按内容估算（72 到 240）：放得下时按比例撑满外框；放不下时每列最多占外框的 42%，好让下一列露出一截。右边还有内容时，边缘有一道渐隐。
- 生成的图片（`GeneratedPictures.tsx`）画在回答里：生成时是流动的色块（`DevelopingField.tsx`），图片到了在原位显现；点开查看器，长按出菜单。插件和浏览器的步骤点开是详情（`StepDetail.tsx`）：输入、输出、脚本和截图。
- 长按回答里的链接，底部弹出它指向哪里（`LinkSheet.tsx`）。同一次长按 Android 还会选中文字，所以弹层打开时正文暂时不可选。
- 回答的过程（`Activity.tsx` 的 `ActivityLine`）和网页一样照 ChatGPT 排：答案之前是一个「已思考 N 秒」折叠块，规则见 [聊天页与前端约定](design/frontend-chat.md)。
  - 展开后没有竖线：模型路上说的话照原样显示；过渡句之间的思考和步骤各收成一行，点开才是细节。
  - 标题行前面的图标和网页一样：模型工作时是 3×3 的点阵波浪（`ThinkingOrb.tsx`，网页同名组件的移植），标题文字上有一道高光从左扫到右（`LiveText`，文字做遮罩、下面滑动一条渐变）；完成后是最后一步工具的图标，只有思考时是灯泡。还没出字时的「正在思考…」行（`Reply.tsx` 的 `QuietLine`）也用同样的点阵和高光。
  - 模型工作时，思考只露最后几行（最高 220），顶上用 SVG 渐隐；这个窗口不能单独滚动，因为每个 token 都会把它拉回末尾。完成后，比 240 高出 48 以上的思考是一个 240 高、能单独滚动的框（嵌在对话列表里的 `ScrollView`，`nestedScrollEnabled`，滑到头时交还列表），上下有更多内容的一边渐隐；短的直接全文。和网页一样。
  - 只有搜索、没有思考时，标题写「搜索了 N 次」，后面叠着来源网站的图标（经服务端 `/favicons/{domain}` 取，没有图标时显示站名首字母）。
  - 搜索步骤写「搜索到 N 个网页」，叠着该次的网站图标（同一网站只出现一次），下一行是搜索词；点开是结果列表（站点、日期、标题、两行摘要），点一条打开网页。读网页的步骤写「已浏览 某站」。
  - 摘要先经 chat-core 的 `plainSnippet` 去掉 Markdown 链接、图片和裸网址再显示。
- 展开或收起回答里的某一块（思考、活动、长代码）时，点的那一行和它上面的内容一帧都不动（`keep-in-place.ts`）。对话列表是倒序的、贴着底部，不这样做的话，展开的内容会把上面的东西顶上去。做法是先把列表的 `maintainVisibleContentPosition` 指到这条消息上面的那一行，再改内容，由原生列表在同一帧里补上滚动；不要改回「量到新高度后再滚」，那样会先跳一下再弹回来。行号按原生视图数，所以列表关掉了 `removeClippedSubviews`。智能 UI 里的控件仍在画完后下一帧补滚动（`shift`）。
- 过程折叠块用 `Unfold.tsx` 展开和收起：260 毫秒，从那一行下面展开；减弱动态效果时直接切换。高度在显示之前就量好，长的思考过程也一样，否则会先按全长铺满屏幕再缩回去。外框要用 `overflow: 'scroll'`：用 `hidden` 时，内容会被压进外框当前的高度，量出来是 0。
- 发送消息时，消息从输入框后面升到它在对话里的位置（`Rise.tsx`，对应网页首条消息时输入框滑到底部的动画；560 毫秒），原有的内容同时上移让出位置，新对话的首页淡出，回答的占位随后淡入。减弱动态效果时没有这些。位移记在 `ChatView` 里而不是消息那一行上，因为途中本地的消息会换成服务端的那条。要等列表真正画到屏幕上再起步（一次 JS 的 `requestAnimationFrame` 加两次界面线程的），否则首条消息会在看不见的时候走完大半路程。
- 公式（`Formula.tsx`、`lib/tex.ts`）：规则和网页一样，只认 `$$…$$`，单独一行的居中显示、太宽可以横向滑动，`$…$` 由 chat-core 的 `promoteInlineMath` 判断。网页用 KaTeX，它要靠浏览器排版，App 用 MathJax 排成 SVG 再画，不需要原生模块；第一次遇到公式才加载。解析在 `lib/emphasis.ts` 的 `marked` 扩展里。写错的公式照原文显示；回答还在输出、公式没写完时先不显示（`withoutOpenFormula`）。行内公式比一行高时，那一段的行高跟着加大（`roomFor`）。不启用会打开链接或加载内容的 TeX 扩展。
- 侧栏（`ConversationDrawer.tsx`）：底色比聊天页深一档（`colors.drawer`）；顶上是头像和名字（点开设置）和新对话；列表最上面是库、定时任务（带启用中的任务数）和插件，下面是对话，无分隔线，当前对话是一块和页面同色、带细边的圆角；底部是浮起的搜索框，键盘弹出时整个侧栏跟着抬高（`KeyboardAvoidingView`）。打开时聊天页被推开而不是被盖住（`drawerType: 'slide'`），按打开程度（`useDrawerProgress`，经 Drawer 的 `screenLayout` 包在每个页面外）圆角变到 32，投影落在侧栏上，大小和深浅不变。对话列表接口不返回附件，所以没有缩略图。
- 启动动画（`components/LaunchScreen.tsx`，挂在根布局 `_layout.tsx` 的最上层）：网页登录页左边那块墨色面板，时间也照网页（`auth.css`）：面板从 0.6 倍的圆角块放大淡入，铺满整个屏幕（0–0.7 秒），白色圆环从面板右边缘、偏下一点的那个点依次展开（0.45 秒起，每圈晚 40 毫秒，各 1.8 秒，越往外越慢），品牌名和标语「话一出口，世界便有了回声。」依次淡入（1.7、1.9 秒）；3 秒后整屏淡出，露出 App。状态栏颜色只在根布局设一处：开屏时浅色，退场时换回跟随主题；别处再挂一个会在黑底上变成黑字。每次冷启动都播；系统启动图在它画出第一帧时就交给它（`onShown` 里 `SplashScreen.hideAsync()`），会话没确定前它不退场；点一下提前结束；系统开了减弱动态效果时不播动画，静止的面板在会话确定后直接消失。
- 新对话页（`Welcome.tsx`）：标志的相切圆放大到整个页面，打开时从公共切点由小到大展开（减弱动态效果时直接显示），延伸到顶栏底下；问候在左下，34 号衬线体，和网页同一套句子（chat-core 的 `greeting.ts`），在第一个中文停顿处换行；再下面是一排建议，图案和文案与网页的 `WelcomeStarters` 相同（`StarterIcon.tsx`），点一下填进输入框并弹出键盘，不直接发送。输入时建议淡出，圆环变淡；屏幕太矮、键盘弹出后放不下问候时，问候淡出，不会被顶栏切掉一半。
- 模型和思考强度在输入框里选，照 ChatGPT 的 App：输入框展开后，「+」旁边写着「模型标志 模型名 强度」，是同一个按钮。点一下，输入框淡出，原位换成强度滑块（见「思考强度滑块」）；滑块上方也写着模型名和强度，点它打开模型面板（`ModelSheet.tsx`）。模型没有强度可调时，直接打开模型面板。收起的输入框和顶栏都不显示模型。
  - 模型面板是底部的 `Sheet`：一行一个模型，图标、名字，选中的打勾；满额的变淡、标「已满」、点不了。点一行立即生效，面板不关，按「完成」回到输入框。面板是单独的窗口（`Modal`），打开时系统会收起键盘；原来键盘开着的，关上后隔 `REFOCUS_MS` 再聚焦输入框，太早 Android 不理会。选择期间 `held` 让输入框保持展开。
  - 模型图标（`components/ModelIcon.tsx`）：哪个模型用哪个图标由 chat-core 的 `model-icons.ts` 决定，网页的 `model-icon.tsx` 也用它（`scripts/sync-model-icons.mjs` 从这个文件读要拷贝哪些图标）。图标文件就是网页 `public/model-icons/` 里那些，App 从服务器的 `/model-icons/` 取，每个文件只取一次，打开菜单前就预先取好（`preloadModelIcons`）。单色和随主题变色的图标用主题的文字颜色画；没有图标的模型显示名字首字母。
- 顶栏（`Header.tsx`）没有底栏、没有投影：左边两条线的侧栏按钮，中间是对话标题（按屏幕居中，两边让出同样的宽度，长了省略；服务器起名之前不显示，起名或改名后经 `title_changed` 自动更新），右边是子智能体、写作（有才显示）和新对话，按下时才有圆底。对话列表延伸到顶栏底下（`marginTop` 为负的顶栏高度），由 `EdgeVeil.tsx` 把正文在碰到按钮之前淡掉：靠屏幕边缘的一段是实的页面底色，再按缓动曲线变到透明，看不出边。输入框底下和侧栏上下用同一个组件。
  - 点标题打开对话导航（`TurnNavigator.tsx`）：每个问题一行，带回答开头，正在读的标出来，8 个以上可以搜索。跳转在 `hooks/turn-navigation.ts`：每一行外面包一个登记过的 View（`nav.row(key)`），量它在屏幕上的位置，一步步滚过去，还没画出来的先按平均高度估。列表顶部伸出屏幕，所以不能用列表自己的可见行。
  - 管理员在服务器开了轨迹记录时，导航面板底部有「轨迹」（`TraceScreen.tsx`），条件和网页一样；解析在 chat-core 的 `trace.ts`。
- 输入框（`Composer.tsx`）是全页唯一浮起的东西（`colors.raised`），28 圆角。平时是一行：「+」和提示文字；有内容可发或正在停止时，墨色的发送钮才长出来，平时不占位置。聚焦、有文字、附件栏有东西、正在选模型或正在改写被拒绝的消息时展开成两行，第二行是「+」、模型和强度、上下文圆环、发送。展开前后 `TextInput` 在组件树里的位置不变，所以点一下展开不会丢焦点；Android 按返回收起键盘时焦点还在，所以在 `keyboardDidHide` 时主动 `blur`，让它收回一行。键盘弹出时页面已经整体抬高了键盘的高度，输入框底下给手势条留的空间要跟着键盘动画收掉（`useReanimatedKeyboardAnimation`），否则输入框和键盘之间会空出一大截。平时输入框底下离手势条再多留 10。
- 输入框浮在对话上：对话占满整页（`transcriptRoom`），在顶栏和输入框底下延伸，输入框四周和下方看到的是对话本身，不是一条白底栏；列表末端（倒序列表的 `paddingTop`）和回到底部的按钮按输入框的实测高度让开，最后一条消息仍完整停在输入框上方。输入框外层 `pointerEvents="box-none"`，空白处的触摸交给下面的列表。
  - 列表的高度始终是整页，键盘出现时整个上移、顶部伸出屏幕，不变矮；伸出去的部分由最上面的 `OldestEdge` 垫高，最早的消息仍能滚到。列表一旦随键盘变高变矮，Android 会滚动它去露出拿着焦点的那段文字（点对话收起键盘时，焦点就落在点到的文字上），对话就从底部跳走。`scrollsChildToFocus={false}` 关掉的是获得焦点那一刻的滚动，两处都要。系统因此不再替改写中的消息滚动，由 `whenKeyboardUp`（`lib/keyboard.ts`）在键盘完全升起后把它移到中间；用固定延时会早于键盘，把它推出屏幕。
  - 输入框展不展开由 `ChatView` 决定（`writing`），两种高度各记一份（`heights`），这样输入框变形和对话让位在同一次渲染里完成；等量到新高度再让位会差一帧。
- 「回到底部」按钮（`JumpButton.tsx`）停在握手机的那只手一侧，换手时滑过去，还不知道是哪只手时在中间。系统不告诉 App 用户用哪只手，所以从滚动对话的拇指轨迹推断（`lib/hand.ts`，纯函数，有测试）：拇指绕着根部转，右手划出的线像 `(`、上端偏右，左手相反；轨迹太直、太短、太横或超过 900 毫秒的都不算，落点在哪一侧只作辅助，因为另一只手的食指也会在那边滑。至少两笔一致才认定，换手约三笔跟上。结果只存在本机（`openchat.hand`）。
  - 手势在 `hooks/hand.ts`：一个从不激活的 `useManualGesture`，和列表自己的滚动（`useNativeGesture`）同时进行，`GestureDetector` 要直接包住 `FlatList`。只在外层 View 上监听不行：手势库不认识的列表一开始滚动，就会取消所有手势；RN 的触摸事件同样会被取消。
- `BlurTargetView`（思考强度滑块要模糊的范围）里只放一个固定的 `View`（`collapsable={false}`）：expo-blur 把它的子 View 转交给自己内部的一个 View，直接子 View 增减或被 React Native 拍平时两边的序号会对不上，Android 上直接崩溃（`addViewAt: failed to insert view`）。
- 联网开关只在「+」菜单里（带开关的一行，拨动时菜单不关），输入框里不再显示。开关用 `Toggle.tsx`（App 的黑白色，不用 Android 默认的青色）。
- 上传（`lib/upload.ts`、`hooks/attachments.ts`）照网页：先 `POST /files` 拿签名地址，再把文件从磁盘 `PUT` 过去（`expo-file-system` 的上传任务，有进度），Content-Type 必须和签名时一致；本地存储给的是相对路径，按服务器地址补全，S3 原样用，都不带登录凭证。挑选、限额、拒绝原因用 chat-core 的 `attachments.ts`。手机照片常是 HEIC 或超过 5 MB，发之前用 `expo-image-manipulator` 转成 JPEG、长边不超过 2560。
- 发送和网页一样先 `take` 出输入框，失败 `restore`、成功 `release`；首条消息被拒且服务器说某些上传不能再用的，按 `returnableFiles` 只还回能用的。
- 消息里的附件（`MessageAttachments.tsx`）：图片排在前面，点开是可以左右翻的查看器；其他文件点开是文件页；已删除的文件显示为灰色；引用的对话点一下就打开。
- 文件页（`FileScreen.tsx`，对应网页的 FilePanel）：挂载就是打开，消息、文件库都用它。PDF 和 Word 在 WebView 里画（`FileWebView.tsx`、`lib/file-pages.ts`），表格用原生网格（`SheetGrid.tsx`，最多 100 列），Markdown、文字、代码直接画；PDF、Word、Markdown 可以切到「文字」。标题栏有复制文字、用其他应用打开、分享。超过 40 MB 不预览。
  - WebView 没有网络：`default-src 'none'`，脚本要带 nonce，页面不能跳转，网页链接交给系统浏览器。文件按 512 KB 一段用 base64 传进去，收到一段才传下一段。
  - 用的就是网页的 `pdfjs-dist` 和 `docx-preview`：安装依赖时 `scripts/vendor-file-views.mjs`（`postinstall`）从 `apps/web` 解析，写成 `src/vendor/{pdf,docx}.gen.js`（不进版本库，约 4 MB）。只装 App 一个包时没有它们，文件页会说预览不了，仍能用其他应用打开。
- 图片查看器（`PictureViewer.tsx`，经 `useViewer()` 打开）：左右翻页、双指或双击放大、下拉关闭、点一下隐藏按钮。请求图片时只有我们自己的服务器才带登录凭证（`lib/picture-share.ts` 的 `pictureHeaders`）。
- 分享进 App（`expo-share-intent`，`ShareInbox.tsx`）：接收 `SEND`/`SEND_MULTIPLE` 的文字、图片和任意文件，打开一个新对话，文字放进输入框，文件进附件栏（等模型列表到了再判断能不能收）。没登录时分享留在 provider 里，登录后再处理；冷启动和 App 已经开着都走这条路。iOS 的分享扩展等做 iOS 时再加（`disableIOS`）。
- `expo-share-intent` 打了补丁（`patches/expo-share-intent@9.0.0.patch`）：分享来的文件读不出来（游标为空、没有读权限）时原版直接让 App 崩溃，补丁改成跳过这个文件并报错。升级这个库时要看补丁还需不需要。

## 文件库、插件、技能

- 文件库（`app/(app)/library.tsx`）：搜索、按类型筛选、网格或列表（记在设备上）。长按或列表里的「⋯」可以打开来源对话、分享、删除。
- 插件（`app/(app)/plugins.tsx`、`components/plugins/`）：安装、卸载、填令牌。令牌只在内存里。OAuth 在系统浏览器里完成，回调要求浏览器里登录着同一个账号的网页版，完成后要自己切回 App；自动跳回需要改服务端的回调。插件做改动前要不要问，在设置的「权限」里。
- 技能（`app/(app)/settings/skills.tsx`、`components/skills/SkillEditor.tsx`）：开关、新建、编辑（多个文件、历史版本）、导入导出。
- 设置页顶上的搜索在 `lib/settings-search.ts`，加设置项时一并加上关键词。
- 长按对话 → 重命名里有「智能命名」。

## 写作块、定时任务、子智能体

- 写作块（`DocumentCard.tsx`、`DocumentScreen.tsx`、`hooks/documents.ts`）：回答里的卡片显示这次写的或改的段落（`changedPassages`），点开全屏。最新版本可以阅读，也可以「编辑」——编辑的是它的 Markdown 原文，不是网页那样的所见即所得（Tiptap 在手机上的选区、键盘都不稳，格式和保存规则不变）。停止打字 1.2 秒保存为新版本，带 `baseVersion`；一次只存一个，模型在这期间写了新版本就 409，提示后载入模型的版本。没有未保存的修改时，显示的就是最新版本，模型写的新版本自己出现。左右箭头翻版本，旧版本只读、可「恢复这个版本」（以它的内容存一个新版本）。编辑时选中一段可以「提出修改请求」：经 `passageFor` 确认这段在文中只出现一次，放进输入框上方的引用卡片，发送时用 `quoteMessage` 包成 `<document-selection>`。对话标题栏有本对话的写作列表。
  - 编辑时键盘上方有格式栏（`EditorBar.tsx`）：加粗、斜体、标题、列表、引用、链接、撤销和重做。改动规则和撤销历史是纯函数（`lib/markdown-edit.ts`、`lib/edit-history.ts`，有测试）。标题栏可以把正文导出为 `.md`。
- 定时任务（`app/(app)/tasks.tsx`、`components/tasks/TaskEditor.tsx`、`hooks/tasks.ts`）：抽屉里进入，列表、空状态的灵感、新建/编辑（日期和时刻用系统选择器 `@react-native-community/datetimepicker`）、立即运行、暂停/恢复、打开对话、删除；表单逻辑和时间描述用 chat-core 的 `tasks.ts`。回答里模型安排的任务是一行，点一下去任务页。后台关掉定时任务时入口不显示。
- 子智能体（`SubagentLines.tsx`、`SubagentPanel.tsx`、`SubagentMark.tsx`、`hooks/subagents.ts`）：回答里派出子智能体是一行（花朵标记的颜色按 id 固定、工作时转动），文字随进度变化，前台等待时可「转到后台」；空闲时送达的报告是一行一个；标题栏按钮和这些行都打开全屏面板：列表（运行中/已完成，可停止、继续）和某个子智能体只读的全过程（复用聊天的回复组件）。文字和进度判断用 chat-core 的 `subagents.ts`。
- 弹出的表单（任务、写作）里，键盘开着时按返回只收起键盘（`lib/back.ts` 的 `lowerKeyboardOr`），不会把表单连同没保存的内容一起关掉。
- 提示（`Toaster.tsx`）出现在标题栏下面：放在底部会被键盘挡住，而发送失败时键盘多半开着。全屏的 `Modal` 是单独的窗口，要各放一个 `Toaster`。

- 弹出的整页表单用 `react-native-keyboard-controller` 的 `KeyboardAvoidingView behavior="padding"` 时，它会用键盘高度覆盖 `paddingBottom`，所以底部安全区要放在里面的底栏上，不能写在它自己的 style 里，否则按钮会压在手势条上。

## 思考强度滑块

点输入框里的「模型 强度」打开 `EffortSlider.tsx`：输入框淡出，一条胶囊在它的位置出现，浮在聊天页下半部分的模糊上，档位是「自动」加上当前模型支持的级别。墨色从左边涨到旋钮，拖动或点击会吸附到最近的一档，上方显示模型名和档名（点它打开模型面板），每换一档轻震一下（`expo-haptics`），松手就生效。点其他地方或按返回键关闭；系统开了减弱动态效果时，吸附和淡入都改成直接切换。

- 键盘不收起：滑块挂在聊天页之外、盖满整个屏幕，按 `useReanimatedKeyboardAnimation` 的键盘高度把模糊区域和胶囊抬到键盘上方，胶囊占输入框的位置。键盘是系统的独立窗口，模糊不了，这一点和 iOS 不同。
- 模糊用 `expo-blur`。Android 上模糊只能看到同一个窗口里的内容，所以聊天页包在 `BlurTargetView` 里，滑块是盖在上面的普通 View，不能用 `Modal`。只模糊屏幕下半部分：一层模糊被渐变遮罩（`@react-native-masked-view/masked-view`）切成从上往下逐渐变强，上面再盖一层同样走向的页面底色。不用遮罩、按位置分几层模糊时，每层的起点都是一条看得见的线；Android 的模糊输出又偏灰、带颗粒，没有那层底色时空白页上会出现灰带。Android 12 以下没有真模糊，只剩那层底色。
- 关闭时模糊的强度随淡出一起降到 0（`useAnimatedProps`）：Android 的模糊不理会外层 View 的透明度，只淡外层会让模糊灰着停到最后一帧。胶囊和旋钮的阴影用 `boxShadow`，不用 `elevation`（elevation 的阴影不随透明度淡出，会留下一团灰）；胶囊比背景淡得快一点、略微缩小，免得白底先消失、只剩旋钮的黑圈飘着。
- 拖动用 gesture-handler 3 的 `usePanGesture`，旋钮由 reanimated 在 UI 线程上移动，只有换档时才回到 JS（更新档名、轻震）。

思考强度在 App 里只写档名，没有图标。灯泡图标（线条数据在 chat-core 的 `thinking-icon.ts`，由 `ThinkingIcon.tsx` 画）用在回答的思考过程上；代表记忆的大脑图标不变。

## 上下文用量

输入框展开后，发送钮左边是一个圆环（`ContextMeter.tsx`，和网页的同名组件一样读 `GET /conversations/{id}/context`）：最近一次请求实际用掉的 token 对比当前所选模型的上下文窗口，超过 80% 变琥珀色、超过 95% 变红。数字和颜色档位由 chat-core 的 `context-gauge.ts` 算，网页也用它。点一下，圆环上方出现和网页提示框一样的深色小卡片：用了多少、还剩多少，压缩后的估算、已压缩为摘要时各多一行说明；4 秒后或再点一下收起。还没有回答过、或模型的窗口未知时不显示。压缩只由 run 自己做，所以这里没有按钮。

## 告诉模型用户在手机上

从 App 发起的 run，系统提示词里多一节「Reading on a phone」（`api/agent_setup.go` 的 `phoneGuide`）：屏幕窄，段落短、少用宽表格、列表不超过两层、代码行尽量短，并且不要提这件事。

- 怎么认出来：只有 App 登录拿到 bearer token（浏览器用 Cookie），`auth.Require` 据此在请求上下文里记 `auth.FromApp`。
- run 在后台执行，请求早已结束，所以 `chooseRun` 把它记进 `runs.from_app`，执行时经 `agent.Scope.FromApp` 交给 `NewSystemPrompt`。
- 服务端自己起的 run（定时任务到点、子智能体报告送达）和子智能体都不加。同一个对话在手机和网页之间换着用时，系统提示词会跟着变，换端那一次提示词缓存失效，之后照常。

## 界面的公共部件

- 按钮用 `Press.tsx`：按下时略微缩小并回弹，减弱动态效果时只变淡。图标统一描边 1.6（根布局的 `LucideProvider`）。输入框用 `TextInput.tsx`，光标和选区是 App 的墨色，不用 Android 主题的绿色。
- 三层高度：贴着页面的没有投影；浮在页面上的用 `colors.raised`；临时弹出的用 `colors.lifted`。界面只用黑白灰，彩色留给内容。
- 对话列表里长按一条，菜单在手指旁边弹出（`ContextMenu.tsx`），像鼠标右键菜单：默认在手指右下方，放不下就翻到另一侧，从靠手指的那个角展开；页面不变暗，被按住的那条保持高亮，点别处或返回键关闭。
- 设置和定时任务的页头用 `PageHeader`（`Header.tsx`）：左边返回、右边至多一个动作，浮在内容上；页面标题是内容的第一行（`PageTitle`，28 号），滚过去以后在页头中间淡入一个小的。
- 底部弹层（`Sheet`）默认是四周留 8、四角都圆的浮动卡片，按住顶部的横条往下拉可以关上；`foot` 放不随内容滚动的按钮；`floating={false}` 才贴底。
- 开关用自己画的 `Toggle`（App 的黑白色，夜间模式下颜色反过来，拨动时轻震一下），不用系统 `Switch`。
- 空页面用 `EmptyState`（`settings/parts.tsx`）：圆底图标、一句说明、添加第一个的按钮。
- 轻震：发送和停止是轻击，长按对话是中等，滑块换档和开关是选择反馈（`expo-haptics`）。

## 设置与记忆

抽屉顶上的头像和名字进入设置（`app/(app)/settings/`，自己是一个 Stack）。首页是分组列表，行直接放在页面上，行间一条从文字处开始的细线（`Group`、`Row`）：账户、外观和语言、自定义指令和记忆、数据、关于、退出登录。各页对应网页设置弹窗的各个 Tab，文案共用 `settings.*`。

- 账户（`account.tsx`、`hooks/account.ts`）：
  - 用户名和邮箱有改动时，底部出现「保存」。
  - 头像用系统相册和系统裁剪框裁成正方形，再用 `expo-image-manipulator` 缩到 256 px，以 PNG 格式 `PUT /me/avatar`。只有后台开了头像上传才能换，移除随时可以。
  - 修改密码默认折叠。
  - 通行密钥：后台开了才显示。用 Credential Manager（`Passkey.create`）添加，请求选项同样要先 `withoutNulls`。点一个通行密钥可以重命名或移除。
  - 头像组件 `UserAvatar` 与网页共用 chat-core 的 `avatar.ts`（颜色和首字）。
- 外观和语言（`lib/appearance.ts`）：存在本机，选了立即生效。主题用 `Appearance.setColorScheme` 覆盖系统设置，所以 `useColors`、状态栏和系统对话框都会跟着变。语言选「跟随系统」时取设备的第一种语言。
- 个性化（`personalization.tsx`）：
  - 自定义指令有改动时才出现「保存」；被审核拒绝时，原因显示在输入框下面，已写的文字保留。
  - 记忆开关立即生效。
- 记忆（`memory.tsx`、`hooks/memory.ts`）：
  - 搜索。
  - 「最近由模型更改」默认折叠，每条可以撤销。
  - 点一条记忆打开全屏编辑器修改；垃圾桶删除前会确认；也可以清空全部。
  - 错误文案和网页是同一份（`chat-core/src/memory-errors.ts`）。
- 数据（`data.tsx`、`hooks/my-data.ts`）：
  - 存储用量条。
  - 导出：先把 `/me/export` 下载到缓存，按服务器给的文件名改名，再交给系统分享面板（存到「文件」、云盘，或发出去）。
  - 删除全部对话前会确认。
  - 手机上没有文件库，所以没有「管理文件」。
- 关于（`about.tsx`）：显示版本号和服务器地址，可以手动检查更新。

开发版的已知现象：在弹出的 Modal 里，用 `adb shell input text` 打出的按键，React Native 会转交给 Activity 处理，连按两次 r 就会重新载入 JS。真实键盘经输入法提交文字，不受影响；正式版没有开发菜单。在模拟器上测试时，避开连续的 r。

## 发布与更新

App 和服务端分开发版。App 用自己的标签：

```bash
git tag android-v1.0.0 && git push origin android-v1.0.0
```

推送 `android-v1.2.3` 或 `android-v1.2.3-rc.1` 后，`.github/workflows/android-release.yml` 会：

1. 取标签里的版本：`APP_VERSION` 是 `1.2.3`，`app.config.ts` 由它算出 `versionCode`。
2. `expo prebuild` 后执行 `./gradlew assembleRelease`，只打 arm64。
3. 创建 Release「Android v1.2.3」，附上 `openchat-android-v1.2.3.apk` 和 `.sha256`。发布说明用 `docs/releases/android-v1.2.3.md`，没有这个文件时，自动生成上一个 App 标签以来的提交列表。带后缀的标签标为预发布。

App 的 Release 一律不标为「最新」（`--latest=false`）：GitHub 的「最新」留给服务端，服务器检查自己的更新只看它（`api/version.go`）。服务端的 `release.yml` 只出镜像，自动生成说明时也从上一个服务端标签算起，不会被夹在中间的 App 标签打乱。App 的版本号和服务端各自独立。

签名：
- APK 用自己的发布密钥签名。config plugin `plugins/with-release-signing.js` 读取 `ANDROID_KEYSTORE_PATH`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`。
- 没设置这些变量时保留 debug 签名，本地构建照常能用，但这样的包不能被正式版覆盖升级。
- 工作流里对应四个 secrets：`ANDROID_KEYSTORE_BASE64`（keystore 的 base64）和另外三个。缺 keystore 时工作流直接失败，不会悄悄发出 debug 签名的包。
- keystore 用下面的命令生成，必须离线备份两份。丢了就再也无法覆盖升级，所有用户只能卸载重装。

  ```bash
  keytool -genkeypair -keystore openchat-release.jks -alias openchat -keyalg RSA -keysize 2048 -validity 10000
  ```
- 构建后工作流会打印签名证书的指纹，要到后台「身份验证 → 通行密钥 → Android 应用」登记。

App 内的更新检查（`src/lib/update.ts`，挑选逻辑在 chat-core 的 `app-releases.ts`）：
- 启动和回到前台时检查，最多每 6 小时一次，用 ETag 缓存，失败不打扰用户。读的是 `releasesRepo` 最近 30 个 Release 的列表，从中找 `android-v*` 标签、带 APK、比装着的版本新的那个，取最新的。
- 版本新旧用 chat-core 的 `semver.ts` 判断，与服务端 `version.go` 是同一套比较。预发布只推给装着预发布的人。开发版（版本号 0.0.0）不自动检查。
- 有新版时由 `UpdatePrompt`（挂在根布局）弹出发布说明，可以「下载并安装」「稍后」或「跳过这个版本」。
- 下载到缓存目录后交给系统安装器（需要 `REQUEST_INSTALL_PACKAGES`）。第一次安装时，系统会引导用户允许 OpenChat 安装应用。
- 设置 → 关于里可以手动检查。

图标和启动图由 `scripts/make-icons.mjs` 用 sharp 生成，来源是 `design/logo-tangent.svg` 和网页的 `public/logo-mark.svg`。改了标志后在 `apps/mobile` 下重新运行它。
