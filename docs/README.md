# docs/

给改这个仓库的 agent 和人看的文档。从仓库根目录的 [AGENTS.md](../AGENTS.md) 查看常用命令和全局规则。`CLAUDE.md` 指向同一份指引。

| 目录或文件 | 内容 |
| --- | --- |
| [前台 UI/UX](design/frontend-ui-ux.md) | 修改用户侧界面时必读，含聊天、登录和个人设置 |
| [后台 UI/UX](design/admin-ui-ux.md) | 修改管理后台时必读，含布局、控件、数据表和管理操作 |
| [design/](design/README.md) | 修改业务逻辑时按功能查阅实现约束与设计理由 |
| [conventions.md](conventions.md) | 代码约定与设计取舍：错误处理、sqlc、分页、会话与密码的实现理由、前端 API 调用、i18n、主题切换、启动画面 |
| [tasks.md](tasks.md) | 常见任务的步骤：加端点、查询、迁移、对话事件、页面、环境变量等，以及验证命令 |
| [pitfalls.md](pitfalls.md) | 已知的坑：症状和原因 |
| [mobile.md](mobile.md) | 手机 App（`apps/mobile`，Expo）：结构、本地运行、通行密钥 |
| [deployment.md](deployment.md)、[deployment.en.md](deployment.en.md) | 部署指南（中文、英文） |
| [releases/](releases/) | 发布说明，每个版本一份 `vX.Y.Z.md`，同时用作 GitHub release 的正文 |
| [research/](research/README.md) | 固定版本的开源项目源码研究与设计建议，不是对我们 API 的说明；当前系统行为以 AGENTS.md、`design/` 和源码为准 |
