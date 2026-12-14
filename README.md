<!-- 文档版本：v2.0 -->
<!-- 文档作者：hehao -->
<!-- 文档时间：2026-12-15 00:25:00 +08:00（Asia/Shanghai） -->

# 织流（ZhiLiu）· 通用 Agent 流水线工作台

> 基于开源项目 [firecrawl/open-agent-builder](https://github.com/firecrawl/open-agent-builder)（MIT）二次改造。
> 上游提供 Next.js + React Flow + LangGraph + Convex + Clerk 的 Agent 工作流底座；本项目新增可本地运行的「织流」工作台与真实执行服务，不依赖外部 SaaS 即可运行真实工作流。

## 一、核心能力

- **可视化编排**：9 类节点、拖拽布局、输出端口→输入端口连线、自环/重复/触发器终点/环路校验、节点配置（Agent、模型、超时、工具、提示词、审批门、重试、执行方式）；
- **真实执行**：本地 Node 服务实际执行 Shell 命令、HTTP 请求、OpenAI 兼容 LLM 调用、本地 MCP 工具；运行状态实时轮询；
- **人工审批**：服务端挂起运行，何豪通过/驳回；驳回意见必填；审批与运行记录持久化；
- **运行中心**：真实运行轨迹、日志、产物、去处理审批、重跑、停止；
- **版本治理**：发布快照、版本递增、回滚、护栏开关（人工审批门强制开启）、审计记录；
- **本地持久化**：`data/zhiliu-db.json`；刷新、重启不丢失；
- **开箱即用的真实模板**：`本地执行 · 命令与 HTTP 体检`（Shell + HTTP + 人工确认，无需模型密钥）。

## 二、启动

```powershell
Set-Location D:\work\zhiliu-agent-builder
node scripts/serve-zhiliu.mjs
# 打开 http://127.0.0.1:4173/
```

首次启动会把 `server/seed.mjs` 种子写入 `data/zhiliu-db.json`。数据文件已在 `.gitignore` 中忽略，不会提交运行数据。

### LLM 配置（可选）

```powershell
$env:OPENAI_API_KEY="sk-..."
# 或 $env:DEEPSEEK_API_KEY="sk-..."
# 可选：$env:LLM_BASE_URL、"$env:LLM_MODEL"
node scripts/serve-zhiliu.mjs
```

未配置密钥时，LLM 节点会明确失败并提示切换到 Shell / HTTP / 直接通过，不会伪造成功。

## 三、真实执行节点

| 执行方式 | 真实行为 |
| --- | --- |
| Shell 命令 | 调用本机 shell 执行节点提示词中的命令，捕获输出/错误，写入日志与产物 |
| HTTP 请求 | 真实请求 URL 或 `{method,url,headers,body}` JSON |
| LLM 调用 | 调用 OpenAI 兼容 `/chat/completions` |
| MCP 工具 | 调用本地 MCP 服务（stdio）暴露的工具 |
| 人工确认 | 服务端暂停运行，等待审批通过后继续；驳回即失败并保留记录 |
| 直接通过 | 编排占位 |

## 四、与本仓库其他部分的关系

| 位置 | 说明 |
| --- | --- |
| `public/zhiliu/` | 工作台前端（HTML/CSS/JS），与 `docs/zhiliu/` 对应文件同源 |
| `app/zhiliu/page.tsx` | Next.js `/zhiliu` 路由，承载同一工作台 |
| `scripts/serve-zhiliu.mjs` | 本地真实执行服务与静态服务 |
| `server/seed.mjs` | 默认流水线、示例运行、版本、护栏种子 |
| `docs/zhiliu/` | 设计文档、操作手册、5 轮评审记录 |
| `README.upstream.md` | 保留的上游原始 README |
| `app/`、`components/`、`convex/`、`lib/` 等 | 上游 open-agent-builder 代码，原样保留 |

上游 Next.js 完整应用仍依赖 Clerk / Convex / Firecrawl 等外部配置，见 `README.upstream.md`；本地真实执行请使用上面的 `node scripts/serve-zhiliu.mjs`。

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

## 五、验证命令

```powershell
node --check public/zhiliu/app.js
node --check scripts/serve-zhiliu.mjs
node scripts/serve-zhiliu.mjs
# 浏览器打开 http://127.0.0.1:4173/，白模板库 → 本地执行 · 命令与 HTTP 体检 → 使用模板 → 运行流水线
```

详细验收与 5 轮评审记录见 `docs/zhiliu/`。

## 六、许可与致谢

- 上游：[firecrawl/open-agent-builder](https://github.com/firecrawl/open-agent-builder)（README 标注 MIT）；
- 保留 `README.upstream.md`；`LICENSE` 为 MIT，含上游 Firecrawl 版权声明与本次修改声明；
- 织流工作台的前端、服务端与文档由 hehao 为本次交付重构完成。
