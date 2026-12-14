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
  agents: [
      { id: 'planner', name: 'Planner', role: '需求规划 Agent', initials: 'PL', color: '#2B3590', bg: '#ECECFA', status: 'online', category: 'planning', model: 'gpt-5.2', desc: '把一句话需求拆成任务、验收标准与风险清单，输出可执行的结构化计划。', skills: ['需求拆解', '验收标准', '风险评估'], tools: ['search', 'docs', 'issue'], success: '98.2%', avg: '42s', runs: 128, prompt: '你是流水线的规划 Agent。先给结论，再列任务、依赖与验收标准；不明确的假设明确标注。', guardrails: '只输出结构化结果；不得跳过人工审批门' },
      { id: 'researcher', name: 'Researcher', role: '资料研究 Agent', initials: 'RE', color: '#14627F', bg: '#E8F2F7', status: 'online', category: 'research', model: 'gpt-5.2', desc: '检索知识库与项目文档，给出带出处的证据摘要，避免凭空编造。', skills: ['知识检索', '证据摘要', '引用核对'], tools: ['kb', 'web', 'docs'], success: '96.4%', avg: '1m08s', runs: 86, prompt: '所有结论必须附来源；没有依据时标注“待确认”，不要补全空白。', guardrails: '禁止访问外网敏感域名；敏感信息脱敏' },
      { id: 'builder', name: 'Builder', role: '开发执行 Agent', initials: 'BU', color: '#5B3D9C', bg: '#F1EDF9', status: 'busy', category: 'build', model: 'gpt-5.2-code', desc: '按方案与范式实现代码，补测试并在提交前自检差异与影响范围。', skills: ['编码实现', '测试编写', '影响面分析'], tools: ['shell', 'git', 'browser'], success: '94.8%', avg: '3m20s', runs: 214, prompt: '先读再改；按文件边界修改；完成前必须构建、测试并记录修改范围。', guardrails: '只允许在功能分支写入；禁止直接推送主分支' },
      { id: 'reviewer', name: 'Reviewer', role: '评审与守门 Agent', initials: 'RV', color: '#983316', bg: '#FAE8E0', status: 'online', category: 'review', model: 'gpt-5.2', desc: '从规范、安全与可维护性角度复核产出，给出可执行的修改意见并触发人工门。', skills: ['代码评审', '安全检查', '一致性检查'], tools: ['diff', 'lint', 'test-report'], success: '99.0%', avg: '55s', runs: 176, prompt: '逐条给出位置、问题、依据与建议动作；标注阻断级问题，不直接改正文。', guardrails: '阻断级问题必须阻止发布；保留审计记录' },
      { id: 'deployer', name: 'Deployer', role: '部署与发布 Agent', initials: 'DP', color: '#0C6450', bg: '#E4F3EE', status: 'online', category: 'release', model: 'gpt-5.2-mini', desc: '按环境台账执行发布、回滚与健康核验，把结果回写到运行记录。', skills: ['发布编排', '健康核验', '回滚'], tools: ['shell', 'k8s', 'health'], success: '97.5%', avg: '2m10s', runs: 61, prompt: '先备份再替换；失败自动回滚；健康检查不等于业务验收。', guardrails: '不可逆操作需二次确认；禁止跳步' },
      { id: 'guardian', name: 'Guardian', role: '安全护栏 Agent', initials: 'GD', color: '#7D551A', bg: '#FAF1DF', status: 'offline', category: 'release', model: 'gpt-5.2-mini', desc: '监控越权工具调用、敏感数据与提示词注入，异常时阻断流程并通知负责人。', skills: ['权限校验', '敏感词检测', '注入防护'], tools: ['policy', 'audit'], success: '99.4%', avg: '18s', runs: 142, prompt: '任何越权或敏感数据访问立即阻断并记录原因。', guardrails: '只读策略库；阻断事件必须进入审计' }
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
