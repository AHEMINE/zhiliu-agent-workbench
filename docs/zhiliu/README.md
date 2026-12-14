<!-- 文档版本：v2.0 -->
<!-- 文档作者：hehao -->
<!-- 文档时间：2026-12-15 00:25:00 +08:00（Asia/Shanghai） -->

# 织流（ZhiLiu）· 通用 Agent 流水线工作台

> 用户：何豪（平台应用事业部 · 流程负责人）
> 定位：可交付、可真实执行工作的 Agent 流水线工作台；不是静态演示页。
> 代码仓库：[AHEMINE/zhiliu-agent-workbench](https://github.com/AHEMINE/zhiliu-agent-workbench)（基于 [firecrawl/open-agent-builder](https://github.com/firecrawl/open-agent-builder) 二次改造）

## 一、本目录与仓库的关系

本目录保存设计文档、操作手册与评审记录；可运行的完整项目在 `D:\work\zhiliu-agent-builder`，并已推送到 GitHub。仓库中包含：

- `public/zhiliu/`：工作台前端（HTML/CSS/JS），本目录的 `index.html`、`styles.css`、`app.js` 与仓库同源；
- `scripts/serve-zhiliu.mjs`：**本地真实执行服务**（Node，无第三方依赖）：静态托管 + JSON 持久化 + 流水线执行 + 审批/停止 + 版本治理 + MCP/DS 集成入口；
- `server/seed.mjs`：默认流水线、示例运行、版本与护栏种子数据；
- `app/zhiliu/page.tsx`：Next.js 路由 `/zhiliu`；
- `docs/zhiliu/`：本目录的设计文档、操作手册与评审记录副本。

## 二、真实执行能力

| 节点执行方式 | 说明 |
| --- | --- |
| Shell 命令 | 真正调用本机 shell 执行节点提示词中的命令，捕获 stdout/stderr 与退出码，写入产物与日志 |
| HTTP 请求 | 真正发起 HTTP 请求（URL 或 `{method,url,headers,body}` JSON） |
| LLM 调用 | 调用 OpenAI 兼容接口；设置 `OPENAI_API_KEY` / `DEEPSEEK_API_KEY`（可选 `LLM_BASE_URL`、`LLM_MODEL`）后生效 |
| MCP 工具 | 通过本地 MCP 服务器执行真实工具调用（见仓库 README） |
| 人工确认 | 服务端持久化挂起运行，等待何豪通过/驳回；驳回意见必填 |
| 直接通过 | 仅用于编排占位节点 |

流水线、节点、连线、运行记录、审批记录、版本与审计保存在 `data/zhiliu-db.json`，刷新或重启服务不丢失。运行中心提供真实运行轨迹、日志与产物；审批、停止与重跑均通过服务端 API 完成。

## 三、启动方式

```powershell
Set-Location D:\work\zhiliu-agent-builder
node scripts/serve-zhiliu.mjs
# 打开 http://127.0.0.1:4173/
```

可选环境变量：`PORT`、`OPENAI_API_KEY` / `DEEPSEEK_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL`、`MCP_SERVERS`。

直接双击打开本目录 `index.html` 时，工作台会进入“离线预览”模式（界面可操作，但运行使用本地模拟），仅用于查看界面；真实工作请通过上面的服务地址访问。

## 四、模板与真实工作流

模板库共 7 个模板，包含 6 个开源框架模式模板和 1 个 **本地执行 · 命令与 HTTP 体检** 模板。该模板不依赖模型密钥，套用后直接运行即可真实执行 `node --version` 与 `https://example.com` 请求，自动停在人工确认，审批通过后完成并生成真实产物。

## 五、文档

- [设计文档](设计文档.md)
- [操作手册](操作手册.md)
- [第 1 轮设计评审与重构方向](reviews/00-设计评审与重构方向.md)
- [第 2 轮用户视角评审](reviews/01-第2轮-用户视角评审.md)
- [第 3 轮系统设计评审](reviews/02-第3轮-系统设计评审.md)
- [第 4 轮质量与无障碍评审](reviews/03-第4轮-质量与无障碍评审.md)

## 五、接入 DS Agent、DS Bot 与本地 MCP

### 1. 本地 MCP（已内置并实测）

- 内置 MCP 服务：`server/local-mcp.mjs`（stdio JSON-RPC），暴露 `project_search`、`project_read_file`、`project_list` 三个真实工具，直接读取项目目录。
- 启动时指定真实项目根：`$env:ZHILIU_PROJECT_ROOT="D:\work\uocamsd\uocamsd"`（默认当前仓库目录）。
- 节点配置：执行方式选择“MCP 工具（本地 MCP 服务）”，提示词填写 JSON：
  `{"server":"local","tool":"project_search","arguments":{"query":"数据血缘","max_results":8}}`
- 模板库已内置“项目需求检索 · 本地 MCP”：依次执行 MCP 检索、MCP 读取片段、人工确认，可直接运行。
- 外部 MCP 服务器：通过 `$env:MCP_SERVERS='{"my":{"command":"node","args":["path/to/server.js"]}}'` 扩展，节点 JSON 的 `server` 指向配置名。
- 已实测：在 `D:\work\uocamsd\uocamsd` 上检索到 `docs/01-需求与基线/中期需求基线对照表.md:19` 的真实需求条目，并读取 `docs/03-功能模块/数据血缘/数据血缘-设计文档.md` 片段，审批通过后生成 3 项真实产物。

### 2. DS Agent（DeepSeek Agent，已接入）

- 节点执行方式“DS Agent（DeepSeek）”调用 DeepSeek 的 OpenAI 兼容 `/chat/completions`。
- 配置：`$env:DEEPSEEK_API_KEY="sk-..."`（或 `DS_AGENT_API_KEY`）；可选 `DS_AGENT_BASE_URL`、`DS_AGENT_MODEL`（默认 `deepseek-chat`）。
- 未配置密钥时节点会明确失败并提示，不会伪造成功；当前环境未提供密钥，因此未做真实联网调用，仅完成代码路径与错误提示验证。

### 3. DS Bot（Webhook Bot，已接入）

- 运行进入人工审批、审批通过/驳回、运行失败/成功时，若配置 `$env:DS_BOT_WEBHOOK_URL`，服务端会向该 Webhook POST：
  `{"msgtype":"text","text":{"content":"..."},"source":"zhiliu","pipeline":"...","run_id":"..."}`。
- 也可把节点执行方式设为“DS Bot 通知”，把节点提示词作为消息内容，在任意位置主动发通知。
- 已实测：使用本地 mock Webhook 接收，运行进入待审批与审批通过各收到 1 条通知（共 2 条）。

## 六、质量验证

- `node --check app.js`、`node --check scripts/serve-zhiliu.mjs`；
- Playwright 实测：真实服务模式下套用本地执行模板 → 保存草稿 → 运行 → Shell/HTTP 真实完成 → 人工审批 → 运行成功，日志出现 `Shell 执行成功` 与 `HTTP 200`，产物 3 项，控制台无错误；
- 4 视口、键盘、审批与确认弹层等质量评审见 `reviews/03-第4轮-质量与无障碍评审.md`。
