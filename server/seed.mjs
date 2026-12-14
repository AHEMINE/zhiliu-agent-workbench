/*
 * @Description: 织流本地执行服务的初始数据：默认流水线、示例运行记录、版本、护栏与审计
 * @Author: hehao
 * @Date: 2026-12-15 00:10:00
 * @LastEditors: hehao
 * @LastEditTime: 2026-12-15 00:10:00
 */

export const seed = {
  pipeline: {
    name: "需求到上线 · 通用研发流水线",
    version: "v3.2",
    trigger: "手动 / Webhook",
    concurrency: "3 并发",
    sla: "10 分钟",
    retry: "失败重试 2 次",
    env: "生产环境"
  },
  nodes: [
    { id: "trigger", type: "trigger", label: "需求触发", sub: "Webhook / 手动", x: 8, y: 28, status: "idle", agent: "", model: "", timeout: "120s", retry: true, tools: [], approval: false, prompt: "", action: "noop" },
    { id: "parse", type: "parse", label: "需求解析", sub: "LLM · 结构化", x: 172, y: 28, status: "idle", agent: "Planner", model: "gpt-5.2", timeout: "120s", retry: true, tools: ["docs"], approval: false, prompt: "解析需求并输出任务与验收标准。", action: "llm" },
    { id: "plan", type: "plan", label: "方案规划", sub: "拆任务与验收", x: 336, y: 28, status: "idle", agent: "Planner", model: "gpt-5.2", timeout: "120s", retry: true, tools: ["docs", "issue"], approval: false, prompt: "", action: "llm" },
    { id: "dev1", type: "agent", label: "开发 Agent A", sub: "前端 / 接口", x: 500, y: 28, status: "idle", agent: "Builder", model: "gpt-5.2-code", timeout: "300s", retry: true, tools: ["shell", "git"], approval: false, prompt: "", action: "llm" },
    { id: "dev2", type: "agent", label: "开发 Agent B", sub: "后端 / 数据", x: 664, y: 28, status: "idle", agent: "Builder", model: "gpt-5.2-code", timeout: "300s", retry: true, tools: ["shell", "git"], approval: false, prompt: "", action: "llm" },
    { id: "merge", type: "merge", label: "合并集成", sub: "冲突检查 · 构建", x: 500, y: 205, status: "idle", agent: "", model: "", timeout: "120s", retry: true, tools: ["git"], approval: false, prompt: "", action: "noop" },
    { id: "test", type: "test", label: "自动测试", sub: "单测 · 集成 · 回归", x: 336, y: 205, status: "idle", agent: "Builder", model: "gpt-5.2-code", timeout: "120s", retry: true, tools: ["shell", "test-report"], approval: false, prompt: "node --version", action: "shell" },
    { id: "review", type: "review", label: "人工评审", sub: "审批后继续", x: 172, y: 205, status: "idle", agent: "Reviewer", model: "gpt-5.2", timeout: "120s", retry: false, tools: ["diff", "test-report"], approval: true, prompt: "", action: "approval" },
    { id: "release", type: "release", label: "发布上线", sub: "部署 · 回执", x: 8, y: 205, status: "idle", agent: "Deployer", model: "gpt-5.2-mini", timeout: "300s", retry: true, tools: ["shell", "health"], approval: false, prompt: "node -e \"console.log('release ok')\"", action: "shell" }
  ],
  edges: [
    { id: "e1", from: "trigger", to: "parse" }, { id: "e2", from: "parse", to: "plan" }, { id: "e3", from: "plan", to: "dev1" }, { id: "e4", from: "plan", to: "dev2" },
    { id: "e5", from: "dev1", to: "merge" }, { id: "e6", from: "dev2", to: "merge" }, { id: "e7", from: "merge", to: "test" }, { id: "e8", from: "test", to: "review" }, { id: "e9", from: "review", to: "release" }
  ],
  runs: [
    { id: "RUN-1047", pipeline: "需求到上线 · 通用研发流水线", version: "v3.2", trigger: "手动", status: "waiting", duration: "2m18s", progress: 88, time: "刚刚", approval: null, approvalNodeId: "review", index: 7, order: ["trigger", "parse", "plan", "dev1", "dev2", "merge", "test", "review", "release"], logs: [], artifacts: [], steps: [
      { nodeId: "trigger", label: "需求触发", status: "done", note: "Webhook 已接收" }, { nodeId: "parse", label: "需求解析", status: "done", note: "结构化完成" }, { nodeId: "plan", label: "方案规划", status: "done", note: "9 个任务已拆分" }, { nodeId: "dev1", label: "开发 Agent A", status: "done", note: "前端改动完成" }, { nodeId: "dev2", label: "开发 Agent B", status: "done", note: "后端改动完成" }, { nodeId: "merge", label: "合并集成", status: "done", note: "构建通过" }, { nodeId: "test", label: "自动测试", status: "done", note: "17 项测试通过" }, { nodeId: "review", label: "人工评审", status: "wait", note: "等待何豪审批" }, { nodeId: "release", label: "发布上线", status: "todo", note: "未开始" }
    ] },
    { id: "RUN-1046", pipeline: "文档审查与修订 · 三阶段", version: "v2.1", trigger: "定时", status: "success", duration: "4m06s", progress: 100, time: "12 分钟前", approval: null, logs: [], artifacts: [], steps: [
      { label: "读取文档", status: "done", note: "3 份文档" }, { label: "格式规则检查", status: "done", note: "38 条规则" }, { label: "内容一致性检查", status: "done", note: "15 条规则" }, { label: "批注生成与落点", status: "done", note: "115 条批注" }, { label: "独立验收", status: "done", note: "PASS_WITH_NOTES" }
    ] },
    { id: "RUN-1045", pipeline: "代码评审与修复建议", version: "v1.4", trigger: "Webhook", status: "failed", duration: "1m42s", progress: 50, time: "28 分钟前", approval: null, logs: [], artifacts: [], steps: [
      { label: "PR 读取", status: "done", note: "42 个文件" }, { label: "差异分析", status: "done", note: "影响面 12 处" }, { label: "测试执行", status: "fail", note: "构建失败：依赖缺失" }, { label: "修复建议", status: "todo", note: "未开始" }, { label: "人工确认", status: "todo", note: "未开始" }
    ] },
    { id: "RUN-1044", pipeline: "知识库问答 · 文档发布", version: "v2.0", trigger: "手动", status: "success", duration: "2m55s", progress: 100, time: "1 小时前", approval: null, logs: [], artifacts: [], steps: [
      { label: "文档输入", status: "done", note: "2 篇新文档" }, { label: "知识检索", status: "done", note: "8 条证据" }, { label: "问答生成", status: "done", note: "3 个回答" }, { label: "引用校验", status: "done", note: "全部命中" }, { label: "发布输出", status: "done", note: "已发布" }
    ] }
  ],
  versions: [
    { version: "v3.2", date: "2026-12-14", note: "增加人工审批意见与运行产物；端口连线校验上线。", author: "何豪", current: true },
    { version: "v3.1", date: "2026-12-10", note: "并行开发节点拆分，合并节点支持冲突检测。", author: "何豪", current: false },
    { version: "v3.0", date: "2026-12-04", note: "统一节点协议、工具网关与运行记录模型。", author: "林清", current: false }
  ],
  guardrails: [
    { id: "g1", title: "Token 预算上限", desc: "单次运行不超过 120k tokens", on: true },
    { id: "g2", title: "工具权限最小化", desc: "按 Agent 分配工具，默认只读", on: true },
    { id: "g3", title: "人工审批门", desc: "发布与不可逆操作前必须人工确认", on: true },
    { id: "g4", title: "敏感信息脱敏", desc: "日志与输出中自动脱敏凭据与个人信息", on: true },
    { id: "g5", title: "审计留存 180 天", desc: "关键操作与审批记录可追溯", on: false }
  ],
  audit: [
    { time: "23:31", text: "何豪 发布了 v3.2", type: "发布" },
    { time: "23:18", text: "自动运行时触发 RUN-1047", type: "运行" },
    { time: "22:54", text: "Guardian 拦截了一次越权工具调用", type: "护栏" },
    { time: "22:30", text: "何豪 更新了人工审批门配置", type: "配置" }
  ],
  todayRuns: 24,
  runSeq: 1048
};
