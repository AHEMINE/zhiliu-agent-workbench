/*
 * @Description: 织流（ZhiLiu）通用 Agent 流水线工作台完整系统交互：路由、状态机、画布端口连线、节点/连线配置、运行与审批、能力中心、模板、发布治理
 * @Author: hehao
 * @Date: 2026-12-14 23:45:00
 * @LastEditors: hehao
 * @LastEditTime: 2026-12-14 23:45:00
 */

(function () {
  'use strict';

  const NODE_META = {
    trigger: { label: '触发器', icon: 'play', bg: '#FAF1DF', color: '#7D551A', tag: 'TRIGGER' },
    parse: { label: '需求解析', icon: 'doc', bg: '#ECECFA', color: '#2B3590', tag: 'PARSE' },
    plan: { label: '规划', icon: 'sliders', bg: '#F1EDF9', color: '#5B3D9C', tag: 'PLAN' },
    agent: { label: 'Agent', icon: 'bot', bg: '#ECECFA', color: '#2B3590', tag: 'AGENT' },
    tool: { label: '工具调用', icon: 'database', bg: '#E4F3EE', color: '#0C6450', tag: 'TOOL' },
    merge: { label: '合并', icon: 'flow', bg: '#ECECFA', color: '#2B3590', tag: 'MERGE' },
    test: { label: '测试', icon: 'check', bg: '#E4F3EE', color: '#0C6450', tag: 'TEST' },
    review: { label: '人工评审', icon: 'shield', bg: '#FAE8E0', color: '#983316', tag: 'HUMAN GATE' },
    release: { label: '发布', icon: 'arrow', bg: '#E4F3EE', color: '#0C6450', tag: 'RELEASE' }
  };

  const ALL_TOOLS = ['kb', 'docs', 'search', 'shell', 'git', 'browser', 'test-report', 'health', 'policy'];
  const VIEW_TITLES = { dashboard: '总览', builder: '编排台', runs: '运行中心', agents: '能力中心', mcp: 'MCP 管理', templates: '模板库', governance: '发布治理' };

  const state = {
    view: 'dashboard',
    pipeline: {
      name: '需求到上线 · 通用研发流水线', version: 'v3.2', trigger: '手动 / Webhook', concurrency: '3 并发',
      sla: '10 分钟', retry: '失败重试 2 次', env: '生产环境', dirty: false
    },
    selection: { kind: null, id: null },
    connectingFrom: null,
    nodes: [],
    edges: [],
    logs: [],
    artifacts: [],
    consoleTab: 'logs',
    running: false,
    pendingApproval: false,
    stopped: false,
    approvalNodeId: null,
    currentRun: null,
    resumedRunId: null,
    runSeq: 1048,
    lastRunStatus: '',
    elapsedTimer: null,
    todayRuns: 24,
    apiOnline: false,
    pollTimer: null,
    serverNotified: null,
    agentFilter: 'all',
    runFilter: 'all',
    templateFilter: 'all',
    agents: [
      { id: 'planner', name: 'Planner', role: '需求规划 Agent', initials: 'PL', color: '#2B3590', bg: '#ECECFA', status: 'online', category: 'planning', model: 'gpt-5.2', desc: '把一句话需求拆成任务、验收标准与风险清单，输出可执行的结构化计划。', skills: ['需求拆解', '验收标准', '风险评估'], tools: ['search', 'docs', 'issue'], success: '98.2%', avg: '42s', runs: 128, prompt: '你是流水线的规划 Agent。先给结论，再列任务、依赖与验收标准；不明确的假设明确标注。', guardrails: '只输出结构化结果；不得跳过人工审批门' },
      { id: 'researcher', name: 'Researcher', role: '资料研究 Agent', initials: 'RE', color: '#14627F', bg: '#E8F2F7', status: 'online', category: 'research', model: 'gpt-5.2', desc: '检索知识库与项目文档，给出带出处的证据摘要，避免凭空编造。', skills: ['知识检索', '证据摘要', '引用核对'], tools: ['kb', 'web', 'docs'], success: '96.4%', avg: '1m08s', runs: 86, prompt: '所有结论必须附来源；没有依据时标注“待确认”，不要补全空白。', guardrails: '禁止访问外网敏感域名；敏感信息脱敏' },
      { id: 'builder', name: 'Builder', role: '开发执行 Agent', initials: 'BU', color: '#5B3D9C', bg: '#F1EDF9', status: 'busy', category: 'build', model: 'gpt-5.2-code', desc: '按方案与范式实现代码，补测试并在提交前自检差异与影响范围。', skills: ['编码实现', '测试编写', '影响面分析'], tools: ['shell', 'git', 'browser'], success: '94.8%', avg: '3m20s', runs: 214, prompt: '先读再改；按文件边界修改；完成前必须构建、测试并记录修改范围。', guardrails: '只允许在功能分支写入；禁止直接推送主分支' },
      { id: 'reviewer', name: 'Reviewer', role: '评审与守门 Agent', initials: 'RV', color: '#983316', bg: '#FAE8E0', status: 'online', category: 'review', model: 'gpt-5.2', desc: '从规范、安全与可维护性角度复核产出，给出可执行的修改意见并触发人工门。', skills: ['代码评审', '安全检查', '一致性检查'], tools: ['diff', 'lint', 'test-report'], success: '99.0%', avg: '55s', runs: 176, prompt: '逐条给出位置、问题、依据与建议动作；标注阻断级问题，不直接改正文。', guardrails: '阻断级问题必须阻止发布；保留审计记录' },
      { id: 'deployer', name: 'Deployer', role: '部署与发布 Agent', initials: 'DP', color: '#0C6450', bg: '#E4F3EE', status: 'online', category: 'release', model: 'gpt-5.2-mini', desc: '按环境台账执行发布、回滚与健康核验，把结果回写到运行记录。', skills: ['发布编排', '健康核验', '回滚'], tools: ['shell', 'k8s', 'health'], success: '97.5%', avg: '2m10s', runs: 61, prompt: '先备份再替换；失败自动回滚；健康检查不等于业务验收。', guardrails: '不可逆操作需二次确认；禁止跳步' },
      { id: 'guardian', name: 'Guardian', role: '安全护栏 Agent', initials: 'GD', color: '#7D551A', bg: '#FAF1DF', status: 'offline', category: 'release', model: 'gpt-5.2-mini', desc: '监控越权工具调用、敏感数据与提示词注入，异常时阻断流程并通知负责人。', skills: ['权限校验', '敏感词检测', '注入防护'], tools: ['policy', 'audit'], success: '99.4%', avg: '18s', runs: 142, prompt: '任何越权或敏感数据访问立即阻断并记录原因。', guardrails: '只读策略库；阻断事件必须进入审计' }
    ],
    skills: [
      { name: '需求拆解', type: '推理', desc: '把模糊需求转为任务树、验收标准与依赖关系。', tags: ['Planner', '结构化'] },
      { name: '知识检索', type: '检索', desc: '混合检索 + 引用回填，输出可复核的证据片段。', tags: ['Researcher', 'RAG'] },
      { name: '代码修改', type: '执行', desc: '按文件边界修改代码，产出差异与影响面摘要。', tags: ['Builder', '工具'] },
      { name: '测试生成', type: '执行', desc: '依据验收标准补单测与回归用例，输出执行报告。', tags: ['Builder', '质量'] },
      { name: '代码评审', type: '评审', desc: '按规范、安全、可维护性三条线给出阻断级问题。', tags: ['Reviewer', '守门'] },
      { name: '发布回滚', type: '运维', desc: '按环境台账执行发布、健康核验与失败回滚。', tags: ['Deployer', '可靠性'] },
      { name: '敏感信息识别', type: '护栏', desc: '对日志、输出与工具参数做脱敏与越权检测。', tags: ['Guardian', '安全'] },
      { name: '审批意见汇总', type: '协作', desc: '把人工审批意见写入运行记录并触发后续动作。', tags: ['何豪', '人机协作'] }
    ],
    templates: [
      { id: 'tpl-langgraph', source: 'langgraph', sourceName: 'LangGraph', category: '编排框架', name: '状态图 · 需求分析', desc: '用状态图组织需求解析、检索增强、方案生成与人工确认，支持检查点回放。', tags: ['状态图', 'Checkpoint', '人工审核'], flow: ['需求输入', '检索增强', '结构化解析', '方案生成', '人工确认'] },
      { id: 'tpl-crewai', source: 'crewai', sourceName: 'CrewAI', category: '编排框架', name: '角色协作 · 调研报告', desc: '以角色分工的 Crew 模式完成检索、分析、写作与复核，发布前进入人工确认。', tags: ['角色 Crew', '任务委派', '报告'], flow: ['任务派发', '研究 Agent', '分析 Agent', '写作 Agent', '人工确认'] },
      { id: 'tpl-autogen', source: 'autogen', sourceName: 'AutoGen', category: '编排框架', name: '群聊协作 · 代码评审', desc: '多 Agent 对话协作，按轮次讨论并收敛评审结论，最后交由人工确认。', tags: ['群聊', '多 Agent', '收敛'], flow: ['代码输入', '评审 Agent', '修复 Agent', '讨论收敛', '人工确认'] },
      { id: 'tpl-openai', source: 'openai', sourceName: 'OpenAI Agents SDK', category: '工程自动化', name: 'Handoff · 客服工单', desc: '按意图路由到不同专长 Agent，交接时携带上下文与护栏策略，最终由人工确认。', tags: ['Handoff', '路由', '护栏'], flow: ['工单接收', '意图识别', 'Handoff 路由', '处理 Agent', '人工确认'] },
      { id: 'tpl-dify', source: 'dify', sourceName: 'Dify', category: '文档', name: '知识库问答 · 文档发布', desc: '知识检索、问答生成、引用校验与发布前人工确认串联，输出可追溯的文档内容。', tags: ['RAG', '知识库', '引用'], flow: ['文档输入', '知识检索', '问答生成', '引用校验', '人工确认'] },
      { id: 'tpl-n8n', source: 'n8n', sourceName: 'n8n', category: '工程自动化', name: '告警处置 · 自动工单', desc: '事件触发后自动分类、查知识库、执行处置并进入人工确认，失败走人工升级。', tags: ['触发器', '事件驱动', '升级'], flow: ['Webhook 触发', '告警分类', '知识匹配', '自动处置', '人工确认'] }
      , { id: 'tpl-local', source: 'zhiliu', sourceName: '织流 · 本地执行', category: '工程自动化', name: '本地执行 · 命令与 HTTP 体检', desc: '真实执行 Shell 命令与 HTTP 请求，人工确认后结束；不依赖模型密钥，适合接本地任务与健康检查。', tags: ['真实执行', 'Shell', 'HTTP'], flow: ['手动触发', '执行 Shell 命令', 'HTTP 健康检查', '人工确认'], actions: ['noop', 'shell', 'http', 'approval'], prompts: ['', 'node --version', 'https://example.com', ''] }
      , { id: 'tpl-mcp', source: 'zhiliu', sourceName: '织流 · 本地 MCP', category: '工程自动化', name: '项目需求检索 · 本地 MCP', desc: '通过本地 MCP 服务检索并读取 uocamsd 项目真实需求文档，人工确认后产出；可替换为任意本地 MCP 工具。', tags: ['真实执行', 'MCP', '项目需求'], flow: ['手动触发', 'MCP 检索需求', 'MCP 读取片段', '人工确认'], actions: ['noop', 'mcp', 'mcp', 'approval'], prompts: ['', '{"server":"local","tool":"project_search","arguments":{"query":"数据血缘","max_results":8}}', '{"server":"local","tool":"project_read_file","arguments":{"path":"docs/03-功能模块/数据血缘/数据血缘-设计文档.md","max_chars":800}}', ''] }
    ],
    pipelines: [],
    mcpServers: [],
    mcpTools: {},
    mcpEditingId: null,
    pipelineList: [
      { name: '需求到上线 · 通用研发流水线', desc: '9 个节点 · 3 个 Agent · 1 个人工审批门', tags: ['编排', '人工门'], status: '运行中', updated: '2 分钟前' },
      { name: '文档审查与修订 · 三阶段', desc: '规则检查 → 批注生成 → 独立验收', tags: ['文档', '规则'], status: '已发布', updated: '1 小时前' },
      { name: '告警处置 · 自动工单', desc: '事件触发 → 分类 → 知识匹配 → 自动处置', tags: ['自动化', '事件'], status: '草稿', updated: '昨天' },
      { name: '代码评审与修复建议', desc: 'PR 审查 → 问题分级 → 修复建议', tags: ['工程', '评审'], status: '已发布', updated: '2 天前' }
    ],
    runs: [
      { id: 'RUN-1047', pipeline: '需求到上线 · 通用研发流水线', version: 'v3.2', trigger: '手动', status: 'waiting', duration: '2m18s', progress: 88, time: '刚刚', approval: null, steps: [
        { label: '需求触发', status: 'done', note: 'Webhook 已接收' }, { label: '需求解析', status: 'done', note: '结构化完成' }, { label: '方案规划', status: 'done', note: '9 个任务已拆分' }, { label: '开发 Agent A', status: 'done', note: '前端改动完成' }, { label: '开发 Agent B', status: 'done', note: '后端改动完成' }, { label: '合并集成', status: 'done', note: '构建通过' }, { label: '自动测试', status: 'done', note: '17 项测试通过' }, { label: '人工评审', status: 'wait', note: '等待何豪审批' }, { label: '发布上线', status: 'todo', note: '未开始' }
      ] },
      { id: 'RUN-1046', pipeline: '文档审查与修订 · 三阶段', version: 'v2.1', trigger: '定时', status: 'success', duration: '4m06s', progress: 100, time: '12 分钟前', approval: null, steps: [
        { label: '读取文档', status: 'done', note: '3 份文档' }, { label: '格式规则检查', status: 'done', note: '38 条规则' }, { label: '内容一致性检查', status: 'done', note: '15 条规则' }, { label: '批注生成与落点', status: 'done', note: '115 条批注' }, { label: '独立验收', status: 'done', note: 'PASS_WITH_NOTES' }
      ] },
      { id: 'RUN-1045', pipeline: '代码评审与修复建议', version: 'v1.4', trigger: 'Webhook', status: 'failed', duration: '1m42s', progress: 50, time: '28 分钟前', approval: null, steps: [
        { label: 'PR 读取', status: 'done', note: '42 个文件' }, { label: '差异分析', status: 'done', note: '影响面 12 处' }, { label: '测试执行', status: 'fail', note: '构建失败：依赖缺失' }, { label: '修复建议', status: 'todo', note: '未开始' }, { label: '人工确认', status: 'todo', note: '未开始' }
      ] },
      { id: 'RUN-1044', pipeline: '知识库问答 · 文档发布', version: 'v2.0', trigger: '手动', status: 'success', duration: '2m55s', progress: 100, time: '1 小时前', approval: null, steps: [
        { label: '文档输入', status: 'done', note: '2 篇新文档' }, { label: '知识检索', status: 'done', note: '8 条证据' }, { label: '问答生成', status: 'done', note: '3 个回答' }, { label: '引用校验', status: 'done', note: '全部命中' }, { label: '发布输出', status: 'done', note: '已发布' }
      ] }
    ],
    activities: [
      { text: 'RUN-1047 已进入人工评审，等待何豪审批', time: '刚刚', type: 'vermilion' },
      { text: '文档审查与修订完成，生成 3 份审核报告', time: '12 分钟前', type: 'jade' },
      { text: '模板库新增 Handoff 路由模板', time: '32 分钟前', type: 'indigo' },
      { text: 'RUN-1045 运行失败，已通知负责人', time: '28 分钟前', type: 'vermilion' }
    ],
    versions: [
      { version: 'v3.2', date: '2026-12-14', note: '增加人工审批意见与运行产物；端口连线校验上线。', author: '何豪', current: true },
      { version: 'v3.1', date: '2026-12-10', note: '并行开发节点拆分，合并节点支持冲突检测。', author: '何豪', current: false },
      { version: 'v3.0', date: '2026-12-04', note: '统一节点协议、工具网关与运行记录模型。', author: '林清', current: false }
    ],
    guardrails: [
      { id: 'g1', title: 'Token 预算上限', desc: '单次运行不超过 120k tokens', on: true },
      { id: 'g2', title: '工具权限最小化', desc: '按 Agent 分配工具，默认只读', on: true },
      { id: 'g3', title: '人工审批门', desc: '发布与不可逆操作前必须人工确认', on: true },
      { id: 'g4', title: '敏感信息脱敏', desc: '日志与输出中自动脱敏凭据与个人信息', on: true },
      { id: 'g5', title: '审计留存 180 天', desc: '关键操作与审批记录可追溯', on: false }
    ],
    audit: [
      { time: '23:31', text: '何豪 发布了 v3.2', type: '发布' },
      { time: '23:18', text: '自动运行时触发 RUN-1047', type: '运行' },
      { time: '22:54', text: 'Guardian 拦截了一次越权工具调用', type: '护栏' },
      { time: '22:30', text: '何豪 更新了人工审批门配置', type: '配置' }
    ]
  };

  const NODE_W = 145, NODE_H = 90, STAGE_W = 832, STAGE_H = 330;

  /* ---------- 初始节点 ---------- */
  state.nodes = [
    { id: 'trigger', type: 'trigger', label: '需求触发', sub: 'Webhook / 手动', x: 8, y: 28, status: 'idle', agent: '', model: '', timeout: '120s', retry: true, tools: [], approval: false, prompt: '', action: 'noop' },
    { id: 'parse', type: 'parse', label: '需求解析', sub: 'LLM · 结构化', x: 172, y: 28, status: 'idle', agent: 'Planner', model: 'gpt-5.2', timeout: '120s', retry: true, tools: ['docs'], approval: false, prompt: '解析需求并输出任务与验收标准。', action: 'llm' },
    { id: 'plan', type: 'plan', label: '方案规划', sub: '拆任务与验收', x: 336, y: 28, status: 'idle', agent: 'Planner', model: 'gpt-5.2', timeout: '120s', retry: true, tools: ['docs', 'issue'], approval: false, prompt: '', action: 'llm' },
    { id: 'dev1', type: 'agent', label: '开发 Agent A', sub: '前端 / 接口', x: 500, y: 28, status: 'idle', agent: 'Builder', model: 'gpt-5.2-code', timeout: '300s', retry: true, tools: ['shell', 'git'], approval: false, prompt: '', action: 'llm' },
    { id: 'dev2', type: 'agent', label: '开发 Agent B', sub: '后端 / 数据', x: 664, y: 28, status: 'idle', agent: 'Builder', model: 'gpt-5.2-code', timeout: '300s', retry: true, tools: ['shell', 'git'], approval: false, prompt: '', action: 'llm' },
    { id: 'merge', type: 'merge', label: '合并集成', sub: '冲突检查 · 构建', x: 500, y: 205, status: 'idle', agent: '', model: '', timeout: '120s', retry: true, tools: ['git'], approval: false, prompt: '', action: 'noop' },
    { id: 'test', type: 'test', label: '自动测试', sub: '单测 · 集成 · 回归', x: 336, y: 205, status: 'idle', agent: 'Builder', model: 'gpt-5.2-code', timeout: '120s', retry: true, tools: ['shell', 'test-report'], approval: false, prompt: 'node --version', action: 'shell' },
    { id: 'review', type: 'review', label: '人工评审', sub: '审批后继续', x: 172, y: 205, status: 'idle', agent: 'Reviewer', model: 'gpt-5.2', timeout: '120s', retry: false, tools: ['diff', 'test-report'], approval: true, prompt: '', action: 'approval' },
    { id: 'release', type: 'release', label: '发布上线', sub: '部署 · 回执', x: 8, y: 205, status: 'idle', agent: 'Deployer', model: 'gpt-5.2-mini', timeout: '300s', retry: true, tools: ['shell', 'health'], approval: false, prompt: 'node -e "console.log(\'release ok\')"', action: 'shell' }
  ];
  state.edges = [
    { id: 'e1', from: 'trigger', to: 'parse' }, { id: 'e2', from: 'parse', to: 'plan' }, { id: 'e3', from: 'plan', to: 'dev1' }, { id: 'e4', from: 'plan', to: 'dev2' },
    { id: 'e5', from: 'dev1', to: 'merge' }, { id: 'e6', from: 'dev2', to: 'merge' }, { id: 'e7', from: 'merge', to: 'test' }, { id: 'e8', from: 'test', to: 'review' }, { id: 'e9', from: 'review', to: 'release' }
  ];
  const DEFAULT_NODES = JSON.parse(JSON.stringify(state.nodes));
  const DEFAULT_EDGES = JSON.parse(JSON.stringify(state.edges));

  /* ---------- 基础工具 ---------- */
  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $all(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function icon(name) { return '<svg class="ic"><use href="#i-' + name + '"/></svg>'; }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function nodeById(id) { return state.nodes.find(function (n) { return n.id === id; }); }
  function edgeById(id) { return state.edges.find(function (e) { return e.id === id; }); }
  function formatTime(ts) { return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }); }
  function formatElapsed(ms) { var s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's'; }
  function statusLabel(s) { return ({ success: '成功', failed: '失败', waiting: '等待审批', running: '运行中', stopped: '已停止', queued: '排队中' })[s] || '等待中'; }
  function statusClass(s) { return s === 'waiting' ? 'waiting' : s; }
  function topoOrder() {
    var indeg = new Map(), adj = new Map();
    state.nodes.forEach(function (n) { indeg.set(n.id, 0); adj.set(n.id, []); });
    state.edges.forEach(function (e) { if (adj.has(e.from) && indeg.has(e.to)) { adj.get(e.from).push(e.to); indeg.set(e.to, indeg.get(e.to) + 1); } });
    var q = state.nodes.filter(function (n) { return indeg.get(n.id) === 0; }).map(function (n) { return n.id; });
    var out = [];
    while (q.length) { var id = q.shift(); out.push(id); (adj.get(id) || []).forEach(function (to) { indeg.set(to, indeg.get(to) - 1); if (indeg.get(to) === 0) q.push(to); }); }
    return out;
  }
  function hasCycle() { return topoOrder().length < state.nodes.length; }
  function createsCycle(from, to) {
    var seen = new Set(), stack = [to];
    while (stack.length) {
      var cur = stack.pop();
      if (cur === from) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      state.edges.filter(function (e) { return e.from === cur; }).forEach(function (e) { stack.push(e.to); });
    }
    return false;
  }
  function validatePipeline() {
    var errors = [], warnings = [];
    var triggers = state.nodes.filter(function (n) { return n.type === 'trigger'; });
    if (!state.nodes.length) errors.push('画布为空，请先添加节点');
    if (!triggers.length) errors.push('缺少触发器节点');
    if (state.nodes.length > 0 && state.nodes.length < 2) errors.push('至少需要 2 个节点才能形成流水线');
    state.nodes.forEach(function (n) {
      if (n.type !== 'trigger' && !state.edges.some(function (e) { return e.to === n.id; })) errors.push('「' + n.label + '」没有输入连线');
    });
    if (hasCycle()) errors.push('连线存在环路，请调整连接');
    if (triggers.length) {
      var reach = new Set(), q = triggers.map(function (n) { return n.id; });
      while (q.length) { var cur = q.shift(); if (reach.has(cur)) continue; reach.add(cur); state.edges.filter(function (e) { return e.from === cur; }).forEach(function (e) { q.push(e.to); }); }
      state.nodes.forEach(function (n) { if (!reach.has(n.id)) errors.push('「' + n.label + '」无法从触发器到达'); });
    }
    if (!state.nodes.some(function (n) { return n.type === 'review' || n.approval; })) errors.push('缺少人工审批门：请配置人工评审节点或开启节点审批开关');
    return { errors: errors, warnings: warnings };
  }
  function nextVersion(v) {
    var m = /^v(\d+)\.(\d+)/.exec(String(v || 'v1.0'));
    if (!m) return 'v1.1';
    return 'v' + m[1] + '.' + (Number(m[2]) + 1);
  }

  function markDirty() {
    state.pipeline.dirty = true;
    var el = $('#builderSaveState');
    if (el) el.textContent = '有未保存更改';
    var health = $('#builderHealth');
    if (health) renderBuilderHealth();
  }
  function toast(msg, type) {
    var toastRoot = $('#toastRoot');
    var el = document.createElement('div');
    el.className = 'toast';
    var warn = type === 'warn' || type === 'error' || type === 'err';
    el.innerHTML = icon(warn ? 'alert' : 'check') + '<span>' + esc(msg) + '</span>';
    if (warn) el.style.borderColor = '#7A3E2E';
    toastRoot.appendChild(el);
    setTimeout(function () { el.style.opacity = '0'; el.style.transform = 'translateY(6px)'; }, 2400);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2800);
  }
  function openModal(title, sub, html) {
    $('#modalTitle').textContent = title;
    $('#modalSub').textContent = sub || '';
    $('#modalBody').innerHTML = html;
    $('#modalRoot').hidden = false;
    document.body.style.overflow = 'hidden';
    var card = $('.modal-card');
    if (card) card.focus();
    var field = $('#modalBody input, #modalBody textarea, #modalBody select');
    if (field) field.focus();
  }
  function closeModal() { $('#modalRoot').hidden = true; document.body.style.overflow = ''; }

  /* ---------- 路由 ---------- */
  function switchView(view, skipHash) {
    if (!VIEW_TITLES[view]) view = 'dashboard';
    if (!$('#modalRoot').hidden) closeModal();
    state.view = view;
    $all('.view').forEach(function (el) { el.classList.toggle('active', el.id === 'view-' + view); });
    $all('.nav-item').forEach(function (btn) { btn.classList.toggle('active', btn.dataset.view === view); });
    $('#crumbView').textContent = VIEW_TITLES[view];
    document.title = VIEW_TITLES[view] + ' · 织流';
    if (!skipHash && location.hash !== '#' + view) location.hash = view;
    if (view === 'dashboard') renderDashboard();
    if (view === 'builder') renderBuilder();
    if (view === 'runs') renderRuns();
    if (view === 'agents') renderAgents();
    if (view === 'mcp') { renderMCP(); if (state.apiOnline && !state.mcpServers.length) loadMcpServers(false); }
    if (view === 'templates') renderTemplates();
    if (view === 'governance') renderGovernance();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------- 总览 ---------- */
  function heroRunData() {
    if (state.running && state.currentRun) {
      return { id: state.currentRun.id, pipeline: state.currentRun.pipeline || state.pipeline.name, version: state.currentRun.version || state.pipeline.version, steps: state.currentRun.order.map(function (id) { var n = nodeById(id); return { label: n ? n.label : id, status: n ? (n.status === 'success' ? 'done' : n.status === 'failed' ? 'fail' : n.status === 'waiting' ? 'wait' : n.status === 'running' ? 'run' : 'todo') : 'todo' }; }), progress: Math.round(state.nodes.filter(function (n) { return n.status === 'success'; }).length / Math.max(1, state.nodes.length) * 100), status: state.pendingApproval ? 'waiting' : 'running', elapsed: formatElapsed(Date.now() - state.currentRun.startedAt), tokens: 12 + Math.round(state.nodes.filter(function (n) { return n.status === 'success'; }).length * 4.2) + 'k' };
    }
    var r = state.runs.find(function (x) { return x.status === 'waiting'; }) || state.runs[0];
    if (!r) return null;
    return { id: r.id, pipeline: r.pipeline, version: r.version || '—', steps: r.steps, progress: r.progress, status: r.status, elapsed: r.duration, tokens: '—' };
  }
  function renderHero() {
    var d = heroRunData();
    if (!d) return;
    $('#heroRunId').textContent = d.id;
    $('#heroTitle').textContent = d.pipeline;
    $('#heroSub').textContent = d.steps.length + ' 个节点 · 3 个 Agent 协作 · ' + state.nodes.filter(function (n) { return n.type === 'review' || n.approval; }).length + ' 个人工审批门 · 版本 ' + d.version;
    var flow = $('#heroFlow'); flow.innerHTML = '';
    d.steps.forEach(function (s, i) {
      if (i > 0) flow.insertAdjacentHTML('beforeend', '<span class="hero-arrow">→</span>');
      var cls = s.status === 'done' ? 'done' : (s.status === 'run' || s.status === 'wait' || s.status === 'running') ? 'active' : '';
      flow.insertAdjacentHTML('beforeend', '<span class="hero-node ' + cls + '"><i></i>' + esc(s.label) + '</span>');
    });
    $('#heroProgress').style.width = d.progress + '%';
    $('#heroStatus').textContent = statusLabel(d.status);
    $('#heroElapsed').textContent = d.elapsed;
    $('#heroNodes').textContent = d.steps.filter(function (s) { return s.status === 'done'; }).length + ' / ' + d.steps.length;
    $('#heroTokens').textContent = d.tokens;
  }
  function renderDecision() {
    var box = $('#decisionCard');
    var pending = state.runs.filter(function (r) { return r.status === 'waiting'; });
    if (!pending.length) {
      box.innerHTML = '<div class="decision-head"><div><h3>需要你决定</h3><p>人工审批与异常升级</p></div><span class="decision-count">0</span></div><div class="decision-empty"><b>今天没有待决策事项</b><p>所有流水线均可自动继续；有新审批时会出现在这里。</p></div><div class="decision-foot">' + icon('shield') + '审批记录会写入审计，不会丢失</div>';
      return;
    }
    var r = pending[0];
    box.innerHTML = '<div class="decision-head"><div><h3>需要你决定</h3><p>人工审批与异常升级</p></div><span class="decision-count">' + pending.length + '</span></div><div class="decision-card"><div class="decision-meta"><span class="tag vermilion">等待审批</span><span class="tag">' + esc(r.id) + '</span><span class="tag indigo">版本 ' + esc(r.version || 'v3.2') + '</span></div><b>「人工评审」等待何豪确认</b><p>' + esc(r.pipeline) + ' 已运行 ' + esc(r.duration) + '，上游节点与测试结果已产出；通过后才会进入发布。</p><div class="decision-actions"><button class="btn primary" type="button" data-action="resume-run" data-id="' + esc(r.id) + '">去处理审批</button><button class="btn ghost" type="button" data-action="view-run" data-id="' + esc(r.id) + '">查看运行</button></div></div><div class="decision-foot">' + icon('clock') + '等待时间会影响交付 SLA，请尽快处理</div>';
  }
  function renderStats() {
    var metrics = [
      { label: '活跃流水线', value: String((state.pipelines && state.pipelines.length) || state.pipelineList.length), unit: '条', delta: '服务端持久化 · 可随时切换' },
      { label: '今日运行', value: String(state.todayRuns), unit: '次', delta: '+12% 较昨日' },
      { label: '成功率', value: '96.8', unit: '%', delta: '+1.4% 较上周' },
      { label: '平均耗时', value: '4m12s', unit: '', delta: '-38s 较上周' },
      { label: '本周节约工时', value: '38', unit: 'h', delta: 'AI 承担重复执行与核对', accent: true }
    ];
    $('#statGrid').innerHTML = metrics.map(function (m) {
      return '<div class="stat ' + (m.accent ? 'accent' : '') + '"><span>' + m.label + '</span><b>' + m.value + '<i>' + m.unit + '</i></b><small>' + m.delta + '</small></div>';
    }).join('');
  }
  function applyPipelineBundle(data) {
    var p = data.pipeline || {};
    state.pipeline = Object.assign({}, state.pipeline, {
      id: p.id || state.pipeline.id, name: p.name || state.pipeline.name, version: p.version || state.pipeline.version,
      desc: p.desc || state.pipeline.desc, tags: p.tags || state.pipeline.tags, trigger: p.trigger || state.pipeline.trigger,
      concurrency: p.concurrency || state.pipeline.concurrency, sla: p.sla || state.pipeline.sla, retry: p.retry || state.pipeline.retry,
      env: p.env || state.pipeline.env, dirty: false
    });
    state.nodes = JSON.parse(JSON.stringify(data.nodes || p.nodes || state.nodes));
    state.edges = JSON.parse(JSON.stringify(data.edges || p.edges || state.edges));
    if (Array.isArray(data.versions)) state.versions = data.versions;
    if (Array.isArray(data.pipelines)) state.pipelines = data.pipelines;
    state.selection = { kind: null, id: null }; state.connectingFrom = null; state.logs = []; state.artifacts = [];
    state.consoleTab = 'logs'; state.pendingApproval = false; state.running = false; state.stopped = false;
    resetStatuses();
  }
  function openServerPipeline(id) {
    if (state.running || state.pendingApproval) { toast('运行中不能切换流水线，请先完成或停止当前运行', 'warn'); return; }
    if (state.pipeline.dirty) { toast('当前流水线有未保存修改，请先点击“保存草稿”再切换', 'warn'); return; }
    fetch('/api/pipelines/' + encodeURIComponent(id), { cache: 'no-store' }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
      if (!res.ok) throw new Error(res.data.error || '读取流水线失败');
      applyPipelineBundle(res.data);
      switchView('builder');
      renderBuilder();
      renderDashboard();
      toast('已打开流水线：' + res.data.pipeline.name);
    }).catch(function (err) { toast('打开流水线失败：' + err.message, 'warn'); });
  }
  function renderPipelineList() {
    var list = (state.pipelines && state.pipelines.length) ? state.pipelines : state.pipelineList;
    $('#pipelineList').innerHTML = list.map(function (p) {
      return '<button class="pipeline-row" type="button" data-action="open-pipeline" data-id="' + esc(p.id || '') + '" data-name="' + esc(p.name) + '"><span class="pipe-icon">' + icon('flow') + '</span><div class="pipe-main"><b>' + esc(p.name) + '</b><small>' + esc(p.desc || '') + '</small><div class="pipe-tags">' + (p.tags || []).map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div></div><div class="pipe-side"><span class="pipe-state ' + (p.status === '草稿' ? 'draft' : '') + '"><i></i>' + esc(p.status || '草稿') + '</span><small>' + esc(p.updated || '刚刚') + '</small></div></button>';
    }).join('');
  }
  function renderActivity() {
    $('#activityList').innerHTML = state.activities.slice(0, 6).map(function (a) {
      return '<div class="activity"><span class="activity-dot ' + (a.type || '') + '"></span><div><p>' + esc(a.text) + '</p><small>' + esc(a.time) + '</small></div></div>';
    }).join('');
  }
  function renderDashboard() {
    syncActiveRun();
    renderHero();
    renderDecision();
    renderStats();
    renderPipelineList();
    renderActivity();
    var pendingCount = state.runs.filter(function (r) { return r.status === 'waiting'; }).length;
    if ($('#todayRuns')) $('#todayRuns').textContent = String(state.todayRuns);
    if ($('#pendingApprovals')) $('#pendingApprovals').textContent = String(pendingCount);
    if ($('#navRunCount')) $('#navRunCount').textContent = String(state.runs.filter(function (r) { return r.status === 'running' || r.status === 'waiting'; }).length);
  }

  /* ---------- 编排台 ---------- */
  function paletteHtml() {
    var items = [
      { type: 'trigger', label: '触发器' }, { type: 'parse', label: '需求解析' }, { type: 'plan', label: '规划' },
      { type: 'agent', label: 'Agent' }, { type: 'tool', label: '工具调用' }, { type: 'merge', label: '合并' },
      { type: 'test', label: '测试' }, { type: 'review', label: '人工评审' }, { type: 'release', label: '发布' }
    ];
    return items.map(function (it) {
      var meta = NODE_META[it.type];
      return '<button class="palette-item" type="button" data-add-node="' + it.type + '"><span class="pi" style="background:' + meta.bg + ';color:' + meta.color + '">' + icon(meta.icon) + '</span><span>' + it.label + '</span>' + icon('plus') + '</button>';
    }).join('');
  }
  function renderBuilderHealth() {
    var v = validatePipeline(), box = $('#builderHealth');
    if (!box) return;
    var parts = [];
    if (v.errors.length) parts.push('<span class="health-pill warn">' + icon('alert') + v.errors.length + ' 项校验未通过</span>');
    else parts.push('<span class="health-pill ok">' + icon('check') + '结构校验通过</span>');
    if (v.warnings.length) parts.push('<span class="health-pill warn">' + icon('alert') + v.warnings[0] + '</span>');
    box.innerHTML = parts.join('');
  }
  function renderBuilderMeta() {
    $('#builderPipelineName').textContent = state.pipeline.name;
    $('#builderVersion').textContent = state.pipeline.version;
    $('#builderSaveState').textContent = state.pipeline.dirty ? '有未保存更改' : '已保存';
    $('#canvasTitle').textContent = state.pipeline.name;
    $('#canvasMeta').textContent = state.nodes.length + ' 个节点 · ' + state.edges.length + ' 条连线 · ' + state.nodes.filter(function (n) { return n.type === 'review' || n.approval; }).length + ' 个人工审批门';
    renderBuilderHealth();
  }
  function renderBuilder() {
    if (!$('#nodePalette').innerHTML.trim()) $('#nodePalette').innerHTML = paletteHtml();
    renderBuilderMeta();
    var canvas = $('#canvasStage');
    var edgeLayer = $('#edgeLayer');
    canvas.innerHTML = '';
    canvas.appendChild(edgeLayer);
    canvas.appendChild(makeNodeLayer());
    drawEdges();
    renderInspector();
    renderConsole();
    updateApprovalPanel();
    updateRunButtons();
    renderConnectHint();
  }
  function makeNodeLayer() {
    var frag = document.createDocumentFragment();
    state.nodes.forEach(function (n) {
      var meta = NODE_META[n.type] || NODE_META.agent;
      var el = document.createElement('div');
      el.className = 'node ' + (n.status || 'idle') +
        (state.selection.kind === 'node' && state.selection.id === n.id ? ' selected' : '') +
        (state.connectingFrom === n.id ? ' connecting-source' : '');
      el.dataset.nodeId = n.id;
      el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
      el.innerHTML = '<span class="port in" role="button" tabindex="0" aria-label="输入端口：' + esc(n.label) + '" data-port="in" data-node="' + esc(n.id) + '"></span><span class="port out" role="button" tabindex="0" aria-label="输出端口：' + esc(n.label) + '" data-port="out" data-node="' + esc(n.id) + '"></span>' +
        '<div class="node-top"><span class="node-icon" style="background:' + meta.bg + ';color:' + meta.color + '">' + icon(meta.icon) + '</span><span class="node-type">' + meta.tag + '</span><span class="node-state"></span></div>' +
        '<div class="node-title">' + esc(n.label) + '</div><div class="node-sub">' + esc(n.sub || '未配置说明') + '</div>';
      el.addEventListener('pointerdown', function (e) { startDrag(e, n.id, el); });
      el.querySelector('.port.out').addEventListener('click', function (e) { e.stopPropagation(); startConnect(n.id); });
      el.querySelector('.port.in').addEventListener('click', function (e) { e.stopPropagation(); finishConnect(n.id); });
      $all('.port', el).forEach(function (p) { p.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (p.dataset.port === 'out') startConnect(n.id); else finishConnect(n.id); } }); });
      frag.appendChild(el);
    });
    return frag;
  }
  function selectNode(id) {
    state.selection = id ? { kind: 'node', id: id } : { kind: null, id: null };
    state.connectingFrom = null;
    updateNodeSelection();
    drawEdges();
    renderInspector();
    renderConnectHint();
  }
  function selectEdge(id) {
    state.selection = id ? { kind: 'edge', id: id } : { kind: null, id: null };
    state.connectingFrom = null;
    updateNodeSelection();
    drawEdges();
    renderInspector();
    renderConnectHint();
  }
  function updateNodeSelection() {
    $all('.node').forEach(function (el) {
      var id = el.dataset.nodeId;
      el.classList.toggle('selected', state.selection.kind === 'node' && state.selection.id === id);
      el.classList.toggle('connecting-source', state.connectingFrom === id);
    });
  }
  function startDrag(e, id, el) {
    if (e.button !== 0 || e.target.closest('.port')) return;
    if (state.running || state.pendingApproval) { selectNode(id); return; }
    e.preventDefault();
    var n = nodeById(id); if (!n) return;
    if (!(state.selection.kind === 'node' && state.selection.id === id)) selectNode(id);
    var startX = e.clientX, startY = e.clientY, ox = n.x, oy = n.y, moved = false;
    function move(ev) {
      var dx = ev.clientX - startX, dy = ev.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      n.x = Math.max(8, Math.min(STAGE_W - NODE_W - 8, Math.round(ox + dx)));
      n.y = Math.max(8, Math.min(STAGE_H - NODE_H - 8, Math.round(oy + dy)));
      el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
      drawEdges();
    }
    function up() {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      if (moved) markDirty(); else renderInspector();
    }
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }
  function drawEdges() {
    var layer = $('#edgeLayer'); if (!layer) return;
    layer.setAttribute('viewBox', '0 0 ' + STAGE_W + ' ' + STAGE_H);
    var html = '<defs><marker id="arrowHead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#B6ACC0"/></marker></defs>';
    state.edges.forEach(function (e) {
      var a = nodeById(e.from), b = nodeById(e.to); if (!a || !b) return;
      var x1, y1, x2, y2;
      if (b.x >= a.x) { x1 = a.x + NODE_W; y1 = a.y + NODE_H / 2; x2 = b.x; y2 = b.y + NODE_H / 2; }
      else { x1 = a.x; y1 = a.y + NODE_H / 2; x2 = b.x + NODE_W; y2 = b.y + NODE_H / 2; }
      var dx = Math.max(40, Math.abs(x2 - x1) * 0.42);
      var c1x = b.x >= a.x ? x1 + dx : x1 - dx;
      var c2x = b.x >= a.x ? x2 - dx : x2 + dx;
      var d = 'M ' + x1 + ' ' + y1 + ' C ' + c1x + ' ' + y1 + ', ' + c2x + ' ' + y2 + ', ' + x2 + ' ' + y2;
      var active = a.status === 'success' && (b.status === 'running' || b.status === 'waiting');
      var selected = state.selection.kind === 'edge' && state.selection.id === e.id;
      html += '<g class="edge-path-group" data-edge-id="' + esc(e.id) + '" tabindex="0" role="button" aria-label="连线：' + esc(a.label) + ' 到 ' + esc(b.label) + '"><path class="edge-hit" d="' + d + '"/><path class="edge ' + (active ? 'active ' : '') + (selected ? 'selected' : '') + '" d="' + d + '" marker-end="url(#arrowHead)"/></g>';
    });
    layer.innerHTML = html;
    $all('.edge-path-group', layer).forEach(function (g) {
      g.addEventListener('click', function (ev) { ev.stopPropagation(); selectEdge(g.dataset.edgeId); });
      g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); selectEdge(g.dataset.edgeId); } });
    });
  }
  function startConnect(id) {
    if (state.pendingApproval || state.running) { toast('运行中不能修改连线'); return; }
    state.connectingFrom = state.connectingFrom === id ? null : id;
    state.selection = { kind: 'node', id: id };
    updateNodeSelection();
    renderConnectHint();
    renderInspector();
  }
  function finishConnect(targetId) {
    if (state.pendingApproval || state.running) { toast('运行中不能修改连线'); return; }
    if (!state.connectingFrom) { toast('请先点击上游节点右侧的输出端口'); return; }
    var from = state.connectingFrom;
    if (from === targetId) { toast('不能连接节点自身'); return; }
    var target = nodeById(targetId);
    if (target && target.type === 'trigger') { toast('触发器不能作为连线终点'); return; }
    if (state.edges.some(function (e) { return e.from === from && e.to === targetId; })) { toast('这两个节点已经连接'); return; }
    if (createsCycle(from, targetId)) { toast('该连线会形成环路，已阻止'); return; }
    var edge = { id: 'e' + Date.now(), from: from, to: targetId };
    state.edges.push(edge);
    state.connectingFrom = null;
    state.selection = { kind: 'edge', id: edge.id };
    markDirty();
    renderBuilder();
    toast('已建立连线');
  }
  function cancelConnect() {
    if (!state.connectingFrom) return false;
    state.connectingFrom = null;
    updateNodeSelection(); renderConnectHint(); renderInspector();
    return true;
  }
  function renderConnectHint() {
    var el = $('#connectHint'); if (!el) return;
    var stage = $('#canvasStage');
    if (state.connectingFrom) {
      var n = nodeById(state.connectingFrom);
      el.textContent = '起点：' + (n ? n.label : '节点') + ' → 请点击目标输入端口（Esc 取消）';
      el.classList.add('active');
      if (stage) stage.classList.add('waiting-connect');
    } else {
      el.textContent = '未处于连线状态';
      el.classList.remove('active');
      if (stage) stage.classList.remove('waiting-connect');
    }
  }
  function addNode(type) {
    if (state.running || state.pendingApproval) { toast('运行中不能修改流水线'); return; }
    var meta = NODE_META[type] || NODE_META.agent;
    var slots = [];
    [28, 205].forEach(function (y) { [8, 172, 336, 500, 664].forEach(function (x) { slots.push({ x: x, y: y }); }); });
    var slot = slots.find(function (s) {
      return !state.nodes.some(function (n) { return Math.abs(n.x - s.x) < 60 && Math.abs(n.y - s.y) < 60; });
    }) || { x: 8 + (state.nodes.length % 5) * 164, y: state.nodes.length % 2 ? 205 : 28 };
    var id = 'n' + Date.now();
    var n = { id: id, type: type, label: meta.label, sub: type === 'review' ? '审批后继续' : '待配置说明', x: slot.x, y: slot.y, status: 'idle', agent: type === 'review' ? 'Reviewer' : (type === 'trigger' ? '' : 'Builder'), model: type === 'trigger' ? '' : 'gpt-5.2', timeout: '120s', retry: true, tools: [], approval: type === 'review', prompt: '', action: type === 'review' ? 'approval' : (type === 'trigger' ? 'noop' : 'llm') };
    state.nodes.push(n);
    state.selection = { kind: 'node', id: id };
    state.connectingFrom = null;
    markDirty();
    renderBuilder();
    toast('已添加「' + n.label + '」，请连接端口');
  }
  function deleteSelection() {
    if (state.running || state.pendingApproval) { toast('运行中不能删除节点或连线', 'warn'); return; }
    if (state.selection.kind === 'node') {
      var n = nodeById(state.selection.id);
      var links = state.edges.filter(function (e) { return e.from === state.selection.id || e.to === state.selection.id; }).length;
      openModal('删除节点？', '删除后会同时移除与该节点相连的连线，操作不可撤销。',
        '<div class="modal-section"><b>' + esc(n ? n.label : '节点') + '</b><p>将删除 1 个节点与 ' + links + ' 条关联连线。删除后可通过模板或重新添加恢复。</p></div><div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">取消</button><button class="btn primary" type="button" data-action="confirm-delete-selection">确认删除</button></div>');
      return;
    } else if (state.selection.kind === 'edge') {
      var eid = state.selection.id;
      state.edges = state.edges.filter(function (e) { return e.id !== eid; });
      state.selection = { kind: null, id: null };
      markDirty(); renderBuilder(); toast('连线已删除');
    } else {
      toast('请先选中节点或连线');
    }
  }
  function confirmDeleteSelection() {
    closeModal();
    if (state.selection.kind !== 'node') return;
    var id = state.selection.id;
    state.nodes = state.nodes.filter(function (n) { return n.id !== id; });
    state.edges = state.edges.filter(function (e) { return e.from !== id && e.to !== id; });
    state.selection = { kind: null, id: null }; state.connectingFrom = null;
    markDirty(); renderBuilder(); toast('节点与关联连线已删除');
  }  async function saveDraft() {
    if (state.apiOnline) {
      try {
        var res = await fetch('/api/pipelines/' + encodeURIComponent(state.pipeline.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pipeline: state.pipeline, nodes: state.nodes, edges: state.edges }) });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || '保存失败');
        state.pipeline.dirty = false;
        if (Array.isArray(data.pipelines)) state.pipelines = data.pipelines;
        if (Array.isArray(data.versions)) state.versions = data.versions;
        if (state.view === 'builder') renderBuilderMeta();
        toast('草稿已保存到本地执行服务，下次打开仍会保留');
      } catch (err) { toast('保存失败：' + err.message, 'warn'); }
      return;
    }
    state.pipeline.dirty = false; if (state.view === 'builder') renderBuilderMeta(); toast('草稿已保存（本地）');
  }
  function renderInspector() {
    var box = $('#inspector');
    if (!box) return;
    if (state.selection.kind === 'edge') {
      var e = edgeById(state.selection.id);
      if (!e) { state.selection = { kind: null, id: null }; renderInspector(); return; }
      var a = nodeById(e.from), b = nodeById(e.to);
      box.innerHTML = '<div class="panel-head tight"><div><h3>连线配置</h3><p>运行时的数据流转</p></div><button class="icon-btn" type="button" data-action="delete-selection" aria-label="删除连线">' + icon('x') + '</button></div><div class="ins-body"><div class="edge-info"><div class="edge-route"><b>' + esc(a ? a.label : e.from) + '</b><span>→</span><b>' + esc(b ? b.label : e.to) + '</b></div><p>触发条件：上游成功后再执行下游；当前原型只支持成功流转。删除连线不会删除节点。</p></div><div class="checkline"><span>连线类型<small>成功流转</small></span><span class="tag indigo">success</span></div><div class="ins-actions"><button class="btn ghost" type="button" data-action="delete-selection">删除连线</button></div></div>';
      return;
    }
    var n = nodeById(state.selection.id);
    if (!n) {
      var v = validatePipeline();
      var lines = [];
      if (v.errors.length) v.errors.forEach(function (msg) { lines.push('<div class="validation-line warn">' + icon('alert') + '<span>' + esc(msg) + '</span></div>'); });
      if (v.warnings.length) v.warnings.forEach(function (msg) { lines.push('<div class="validation-line warn">' + icon('alert') + '<span>' + esc(msg) + '</span></div>'); });
      if (!lines.length) lines.push('<div class="validation-line">' + icon('check') + '<span>结构校验通过，可以运行或发布</span></div>');
      box.innerHTML = '<div class="panel-head tight"><div><h3>流水线概览</h3><p>选择节点或连线进行编辑</p></div></div><div class="ins-body"><div class="ins-empty">点击画布中的节点修改配置；点击节点右侧输出端口，再点目标节点左侧输入端口建立连线；点击连线可查看并删除。</div><div class="checkline"><span>节点<small>可执行步骤</small></span><b>' + state.nodes.length + '</b></div><div class="checkline"><span>连线<small>数据流转</small></span><b>' + state.edges.length + '</b></div><div class="checkline"><span>人工审批门<small>需要人确认后继续</small></span><b>' + state.nodes.filter(function (x) { return x.type === 'review' || x.approval; }).length + '</b></div><div class="ins-validation">' + lines.join('') + '</div><div class="ins-actions"><button class="btn soft" type="button" data-action="open-settings">流水线设置</button></div></div>';
      return;
    }
    var meta = NODE_META[n.type] || NODE_META.agent;
    var agentOpts = state.agents.map(function (a) { return '<option ' + (a.name === n.agent ? 'selected' : '') + '>' + esc(a.name) + '</option>'; }).join('');
    var modelOpts = ['gpt-5.2', 'gpt-5.2-code', 'gpt-5.2-mini'].map(function (m) { return '<option ' + (n.model === m ? 'selected' : '') + '>' + m + '</option>'; }).join('');
    var timeoutOpts = ['60s', '120s', '300s', '600s'].map(function (t) { return '<option ' + (n.timeout === t ? 'selected' : '') + '>' + t + '</option>'; }).join('');
    var toolChips = ALL_TOOLS.map(function (t) { var on = (n.tools || []).indexOf(t) >= 0; return '<button type="button" class="chip ' + (on ? 'indigo' : '') + '" data-node-tool="' + t + '">' + t + '</button>'; }).join('');
    box.innerHTML = '<div class="panel-head tight"><div><h3>节点配置</h3><p>' + esc(meta.label) + ' · ' + esc(n.id) + '</p></div><button class="icon-btn" type="button" data-action="delete-selection" aria-label="删除节点">' + icon('x') + '</button></div><div class="ins-body">' +
      '<div class="field"><label>节点名称<span style="font-weight:400;color:var(--faint)">' + esc(n.type) + '</span></label><input id="insLabel" value="' + esc(n.label) + '" maxlength="24"></div>' +
      '<div class="field"><label>说明</label><input id="insSub" value="' + esc(n.sub || '') + '" maxlength="36"></div>' +
      '<div class="field"><label>负责 Agent</label><select id="insAgent"><option value="">不指定</option>' + agentOpts + '</select></div>' +
      '<div class="field-row"><div class="field"><label>模型</label><select id="insModel">' + (n.model ? modelOpts : '<option value="">—</option>') + '</select></div><div class="field"><label>超时</label><select id="insTimeout">' + timeoutOpts + '</select></div></div>' +
      '<div class="field"><label>执行方式<span style="font-weight:400;color:var(--faint)">真实执行引擎</span></label><select id="insAction" ' + (n.type === 'review' ? 'disabled' : '') + '>' +
      [['llm', 'LLM 调用（OpenAI 兼容）'], ['dsh_agent', 'DSH Agent（调用 DSH 智能体）'], ['dsh_bot', 'DSH Bot（DS Bot 会话消息）'], ['ds_agent', 'DeepSeek API'], ['mcp', 'MCP 工具（本地 MCP 服务）'], ['ds_bot', 'Webhook Bot 通知'], ['shell', '执行 Shell 命令'], ['http', 'HTTP 请求'], ['noop', '直接通过'], ['approval', '人工确认']].map(function (a) { return '<option value="' + a[0] + '" ' + (n.action === a[0] ? 'selected' : '') + '>' + a[1] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>可用工具</label><div class="chips">' + toolChips + '</div></div>' +
      '<div class="field"><label>节点提示词</label><textarea id="insPrompt" placeholder="告诉这个节点要做什么、不要做什么">' + esc(n.prompt || '') + '</textarea></div>' +
      '<div class="checkline"><span>人工审批门<small>' + (n.type === 'review' ? '人工评审节点强制审批，不可绕过' : '运行到该节点会暂停等待确认') + '</small></span><label class="switch"><input type="checkbox" id="insApproval" ' + (n.approval || n.type === 'review' ? 'checked' : '') + ' ' + (n.type === 'review' ? 'disabled' : '') + '><span></span></label></div>' +
      '<div class="checkline"><span>失败自动重试<small>最多 2 次，指数退避</small></span><label class="switch"><input type="checkbox" id="insRetry" ' + (n.retry ? 'checked' : '') + '><span></span></label></div>' +
      '<div class="ins-actions"><button class="btn soft" type="button" data-action="save-node-config">保存配置</button><button class="btn ghost" type="button" data-action="delete-selection">删除节点</button></div></div>';
    bindInspector(n);
  }
  function bindInspector(n) {
    if (state.running || state.pendingApproval) {
      $all('input, select, textarea, button', $('#inspector')).forEach(function (el) { el.disabled = true; });
      return;
    }
    var labelInput = $('#insLabel'); if (labelInput) labelInput.addEventListener('input', function () { n.label = labelInput.value; var el = document.querySelector('.node[data-node-id="' + n.id + '"] .node-title'); if (el) el.textContent = n.label; markDirty(); });
    var subInput = $('#insSub'); if (subInput) subInput.addEventListener('input', function () { n.sub = subInput.value; var el = document.querySelector('.node[data-node-id="' + n.id + '"] .node-sub'); if (el) el.textContent = n.sub || '未配置说明'; markDirty(); });
    var agentSel = $('#insAgent'); if (agentSel) agentSel.addEventListener('change', function () { n.agent = agentSel.value; markDirty(); });
    var modelSel = $('#insModel'); if (modelSel) modelSel.addEventListener('change', function () { n.model = modelSel.value; markDirty(); });
    var timeoutSel = $('#insTimeout'); if (timeoutSel) timeoutSel.addEventListener('change', function () { n.timeout = timeoutSel.value; markDirty(); });
    var actionSel = $('#insAction'); if (actionSel) actionSel.addEventListener('change', function () {
      n.action = n.type === 'review' ? 'approval' : actionSel.value;
      if (n.action === 'approval') n.approval = true;
      markDirty();
      if (state.selection.kind === 'node' && state.selection.id === n.id) renderInspector();
    });
    var promptInput = $('#insPrompt'); if (promptInput) promptInput.addEventListener('input', function () { n.prompt = promptInput.value; markDirty(); });
    var approval = $('#insApproval'); if (approval) approval.addEventListener('change', function () { if (n.type === 'review') { n.approval = true; return; } n.approval = approval.checked; markDirty(); renderBuilderHealth(); });
    var retry = $('#insRetry'); if (retry) retry.addEventListener('change', function () { n.retry = retry.checked; markDirty(); });
    $all('[data-node-tool]', $('#inspector')).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var tool = btn.dataset.nodeTool;
        n.tools = n.tools || [];
        var i = n.tools.indexOf(tool);
        if (i >= 0) n.tools.splice(i, 1); else n.tools.push(tool);
        markDirty(); renderInspector();
      });
    });
  }

  /* ---------- 控制台 ---------- */
  function pushLog(nodeLabel, msg, kind) {
    state.logs.push({ time: formatTime(Date.now()), node: nodeLabel, msg: msg, kind: kind || '' });
    renderConsole();
  }
  function renderConsole() {
    var logsEl = $('#runLogs'), artEl = $('#runArtifacts');
    if (!logsEl || !artEl) return;
    $all('.console-tab').forEach(function (b) { b.classList.toggle('active', b.dataset.consoleTab === state.consoleTab); });
    logsEl.hidden = state.consoleTab !== 'logs';
    artEl.hidden = state.consoleTab !== 'artifacts';
    if (state.consoleTab === 'logs') {
      logsEl.innerHTML = state.logs.length ? state.logs.map(function (l) {
        return '<div class="log-line ' + l.kind + '"><span class="log-time">' + esc(l.time) + '</span><span class="log-tag">' + esc(l.node) + '</span><span class="log-msg">' + esc(l.msg) + '</span></div>';
      }).join('') : '<div class="log-empty">// 点击“运行流水线”开始；日志、节点状态与审批将在这里实时展示。</div>';
      logsEl.scrollTop = logsEl.scrollHeight;
    } else {
      artEl.innerHTML = state.artifacts.length ? '<div class="artifact-grid">' + state.artifacts.map(function (a) {
        return '<div class="artifact"><small>' + esc(a.label) + '</small><b>' + esc(a.value) + '</b><span>' + esc(a.meta || '') + '</span></div>';
      }).join('') + '</div>' : '<div class="log-empty">// 运行完成后会生成变更 PR、测试报告、发布回执与审计记录。</div>';
    }
  }
  function updateRunButtons() {
    var runBtn = $('#builderRunBtn'), stopBtn = $('#stopRunBtn'), stateEl = $('#consoleState');
    if (runBtn) { runBtn.disabled = state.running; runBtn.innerHTML = icon('play') + (state.running ? '运行中…' : '运行流水线'); }
    if (stopBtn) stopBtn.disabled = !state.running;
    if (stateEl) {
      var hasErr = state.logs.some(function (l) { return l.kind === 'err'; });
      var finished = state.lastRunStatus === 'success' ? '成功' : state.lastRunStatus === 'failed' ? '失败' : state.lastRunStatus === 'stopped' ? '已停止' : (state.logs.length ? '已结束' : '空闲');
      stateEl.textContent = state.running ? (state.pendingApproval ? '等待审批' : '运行中') : (state.stopped ? '已停止' : (state.lastRunStatus === 'success' ? '成功' : (hasErr ? '失败' : finished)));
      stateEl.className = 'console-state ' + (state.running ? (state.pendingApproval ? 'waiting' : 'running') : (state.stopped ? 'waiting' : (state.lastRunStatus === 'success' ? 'success' : (hasErr ? 'failed' : (state.logs.length ? 'success' : '')))));
    }
  }
  function updateApprovalPanel() {
    var panel = $('#approvalPanel'); if (!panel) return;
    if (!state.pendingApproval) { panel.hidden = true; return; }
    panel.hidden = false;
    var n = nodeById(state.approvalNodeId);
    $('#approvalNodeName').textContent = n ? n.label : '人工评审';
  }
  function resetStatuses() { state.nodes.forEach(function (n) { n.status = 'idle'; }); }
  function resetDefaultPipeline() {
    state.nodes = JSON.parse(JSON.stringify(DEFAULT_NODES));
    state.edges = JSON.parse(JSON.stringify(DEFAULT_EDGES));
    state.pipeline.name = '需求到上线 · 通用研发流水线';
    state.pipeline.version = 'v3.2';
    state.pipeline.dirty = false;
  }
  function makeArtifacts(status, approval) {
    if (status === 'success') return [
      { label: '变更 PR', value: '#248 · feat/agent-flow', meta: 'Builder' },
      { label: '测试报告', value: '17 passed / 0 failed', meta: 'Builder' },
      { label: '发布回执', value: 'prod · rev 7c31a', meta: 'Deployer' },
      { label: '审批记录', value: approval ? '何豪 · ' + (approval.decision === 'approved' ? '通过' : '驳回') : '人工审批门已启用', meta: '人工门' }
    ];
    if (status === 'failed') return [{ label: '失败诊断', value: '测试依赖缺失', meta: '自动生成' }];
    if (status === 'stopped') return [{ label: '停止记录', value: '由何豪手动停止', meta: '运行时' }];
    return [];
  }
  function syncActiveRun() {
    if (state.apiOnline) return;
    if (!state.currentRun || !state.currentRun.order) return;
    if (!state.running && !state.pendingApproval) return;
    var run = state.currentRun, order = run.order;
    var steps = order.map(function (id) {
      var n = nodeById(id);
      return { label: n ? n.label : id, status: n ? (n.status === 'success' ? 'done' : n.status === 'failed' ? 'fail' : n.status === 'waiting' ? 'wait' : 'todo') : 'todo', note: n ? (n.status === 'success' ? '完成' : n.status === 'failed' ? '未通过' : n.status === 'waiting' ? '等待审批' : '未执行') : '' };
    });
    var done = steps.filter(function (s) { return s.status === 'done'; }).length;
    run.steps = steps;
    run.logs = state.logs.slice();
    run.artifacts = state.artifacts.slice();
    run.progress = run.status === 'success' ? 100 : Math.round(done / Math.max(1, steps.length) * 100);
    run.duration = formatElapsed(Date.now() - (run.startedAt || Date.now()));
    run.status = state.pendingApproval ? 'waiting' : 'running';
    run.time = '刚刚';
  }
  function applyServerRun(run) {
    if (!run || !run.id) return;
    if (!state.runs.some(function (r) { return r.id === run.id; })) state.runs.unshift(run); else state.runs = state.runs.map(function (r) { return r.id === run.id ? run : r; });
    state.currentRun = run;
    var map = { done: 'success', fail: 'failed', wait: 'waiting', running: 'running', todo: 'idle' };
    if (run.pipelineSnapshot && run.pipelineSnapshot.nodes) {
      state.pipeline.name = run.pipelineSnapshot.name;
      state.pipeline.version = run.pipelineSnapshot.version;
      state.nodes = JSON.parse(JSON.stringify(run.pipelineSnapshot.nodes));
      state.edges = JSON.parse(JSON.stringify(run.pipelineSnapshot.edges));
    }
    state.nodes.forEach(function (n) {
      var st = (run.steps || []).find(function (s) { return s.nodeId === n.id; });
      n.status = st ? (map[st.status] || 'idle') : 'idle';
    });
    state.logs = run.logs || [];
    state.artifacts = run.artifacts || [];
    state.pendingApproval = run.status === 'waiting';
    state.approvalNodeId = run.approvalNodeId || null;
    state.running = run.status === 'running' || run.status === 'waiting';
    state.stopped = run.status === 'stopped';
    state.lastRunStatus = (run.status === 'success' || run.status === 'failed') ? run.status : '';
    updateApprovalPanel();
    if (state.view === 'builder') renderBuilder();
    else if (state.view === 'runs') renderRuns();
    else if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'governance') renderGovernance();
  }
  function refreshServerMeta() {
    fetch('/api/bootstrap', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (data) {
      if (!data) return;
      state.runs = data.runs || state.runs;
      if (Array.isArray(data.pipelines)) state.pipelines = data.pipelines;
      if (Array.isArray(data.agents)) state.agents = data.agents;
      if (Array.isArray(data.mcpServers)) state.mcpServers = data.mcpServers;
      state.audit = data.audit || state.audit;
      if (Array.isArray(data.versions)) state.versions = data.versions;
      state.guardrails = data.guardrails || state.guardrails;
      state.todayRuns = data.todayRuns != null ? data.todayRuns : state.todayRuns;
      if (state.view === 'dashboard') renderDashboard();
      if (state.view === 'runs') renderRuns();
      if (state.view === 'governance') renderGovernance();
    }).catch(function () {});
  }
  function pollServerRun(id) {
    if (state.pollTimer) clearTimeout(state.pollTimer);
    fetch('/api/runs/' + encodeURIComponent(id), { cache: 'no-store' }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
      if (!res.ok) throw new Error(res.data.error || '获取运行失败');
      var run = res.data;
      applyServerRun(run);
      if (run.status === 'running' || run.status === 'waiting') {
        state.pollTimer = setTimeout(function () { pollServerRun(id); }, 450);
      } else {
        state.pollTimer = null;
        if (state.serverNotified !== run.id) {
          state.serverNotified = run.id;
          toast(run.status === 'success' ? '真实运行成功，已写入运行记录' : run.status === 'stopped' ? '运行已停止，已保留记录' : '运行失败，请查看运行日志', run.status === 'failed' ? 'warn' : 'ok');
        }
        refreshServerMeta();
      }
    }).catch(function (err) {
      toast('连接执行服务失败：' + err.message + '，正在重试', 'warn');
      state.pollTimer = setTimeout(function () { pollServerRun(id); }, 1600);
    });
  }
  async function apiStartRun(sourceRunId) {
    state.selection = { kind: null, id: null };
    state.connectingFrom = null;
    state.logs = []; state.artifacts = []; state.consoleTab = 'logs';
    state.running = true; state.pendingApproval = false; state.stopped = false; state.lastRunStatus = '';
    state.approvalNodeId = null; state.serverNotified = null;
    try {
      var res = await fetch('/api/runs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pipelineId: state.pipeline.id, pipeline: state.pipeline, nodes: state.nodes, edges: state.edges, guardrails: state.guardrails.filter(function (g) { return g.on; }).map(function (g) { return g.title; }), sourceRunId: sourceRunId || null })
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || '启动失败');
      state.runs = state.runs.filter(function (r) { return r.id !== data.run.id; });
      state.runs.unshift(data.run);
      state.currentRun = data.run;
      state.todayRuns = data.todayRuns || state.todayRuns;
      if (Array.isArray(data.pipelines)) state.pipelines = data.pipelines;
      if (state.view !== 'builder') switchView('builder');
      renderBuilder();
      pollServerRun(data.run.id);
    } catch (err) {
      state.running = false; state.lastRunStatus = 'failed';
      toast('无法启动真实运行：' + err.message, 'warn');
      if (state.view === 'builder') renderBuilder(); else renderDashboard();
    }
  }
  async function loadServerState() {
    if (location.protocol === 'file:') {
      state.apiOnline = false;
      var chipFile = document.querySelector('.env-chip'); if (chipFile) chipFile.textContent = '未连接执行服务';
      return;
    }
    try {
      var res = await fetch('/api/bootstrap', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      state.apiOnline = true;
      if (Array.isArray(data.pipelines)) state.pipelines = data.pipelines;
      if (Array.isArray(data.agents)) state.agents = data.agents;
      if (data.pipeline) {
        state.pipeline = Object.assign({}, state.pipeline, data.pipeline);
        if (Array.isArray(data.nodes) && data.nodes.length) state.nodes = data.nodes;
        if (Array.isArray(data.edges)) state.edges = data.edges;
      }
      if (Array.isArray(data.runs)) state.runs = data.runs;
      if (Array.isArray(data.versions)) state.versions = data.versions;
      if (Array.isArray(data.guardrails)) state.guardrails = data.guardrails;
      if (Array.isArray(data.audit)) state.audit = data.audit;
      if (data.todayRuns != null) state.todayRuns = data.todayRuns;
      state.runSeq = Math.max(state.runSeq || 0, data.runSeq || 0);
      state.apiOnline = true;
      var chip = document.querySelector('.env-chip'); if (chip) chip.innerHTML = '本地执行服务 · <b>已连接</b>';
      if (state.view === 'builder') renderBuilder(); else if (state.view === 'runs') renderRuns(); else if (state.view === 'agents') renderAgents(); else if (state.view === 'templates') renderTemplates(); else if (state.view === 'governance') renderGovernance(); else renderDashboard();
    } catch (err) {
      state.apiOnline = false;
      var chip2 = document.querySelector('.env-chip'); if (chip2) chip2.textContent = '未连接执行服务';
    }
  }
  function startRun(sourceRunId) {
    if (state.pendingApproval) { switchView('builder'); toast('当前有运行等待人工审批，请先处理审批'); return; }
    if (state.running) { switchView('builder'); toast('已有运行中的流水线'); return; }
    var v = validatePipeline();
    if (v.errors.length) {
      switchView('builder');
      toast('无法运行：' + v.errors[0], 'warn');
      state.selection = { kind: null, id: null };
      renderBuilder();
      return;
    }
    if (state.apiOnline) { apiStartRun(sourceRunId); return; }
    resetStatuses();
    state.selection = { kind: null, id: null };
    state.connectingFrom = null;
    state.logs = [];
    state.artifacts = [];
    state.consoleTab = 'logs';
    state.running = true;
    state.pendingApproval = false;
    state.stopped = false;
    state.lastRunStatus = '';
    state.approvalNodeId = null;
    state.runs.forEach(function (r) {
      if (r.status === 'waiting' && r.pipeline === state.pipeline.name) {
        r.status = 'stopped'; r.time = '刚刚';
        r.steps = (r.steps || []).map(function (s) { return s.status === 'wait' ? { label: s.label, status: 'todo', note: '已被新运行取代' } : s; });
      }
    });
    var runId = 'RUN-' + state.runSeq;
    var run = {
      id: runId, pipeline: state.pipeline.name, version: state.pipeline.version, trigger: sourceRunId ? '重跑 ' + sourceRunId : '手动', status: 'running',
      duration: '0s', progress: 0, time: '刚刚', steps: [], logs: [], artifacts: [], approval: null,
      order: topoOrder(), index: 0, startedAt: Date.now(),
      guardrails: state.guardrails.filter(function (g) { return g.on; }).map(function (g) { return g.title; })
    };
    state.runs.unshift(run);
    state.currentRun = run;
    state.runSeq++;
    state.todayRuns++;
    state.activities.unshift({ text: runId + ' 已启动，等待节点执行', time: '刚刚', type: 'indigo' });
    state.audit.unshift({ time: formatTime(Date.now()), text: '何豪 启动运行 ' + runId + ' · ' + state.pipeline.name, type: '运行' });
    if (state.view !== 'builder') switchView('builder');
    renderBuilder();
    pushLog('SYSTEM', '运行开始 · ' + runId + ' · ' + state.pipeline.name + ' · ' + state.pipeline.version, '');
    state.elapsedTimer = setInterval(function () { if (state.running) { var el = $('#heroElapsed'); if (el) el.textContent = formatElapsed(Date.now() - state.currentRun.startedAt); } }, 1000);
    processRun();
  }
  async function processRun() {
    while (state.running && !state.pendingApproval) {
      if (!state.currentRun || state.currentRun.index >= state.currentRun.order.length) { completeRun('success'); return; }
      var id = state.currentRun.order[state.currentRun.index];
      var node = nodeById(id);
      if (!node) { state.currentRun.index++; continue; }
      node.status = 'running';
      syncActiveRun();
      if (state.view === 'builder') renderBuilder(); else renderDashboard();
      pushLog(node.label, '开始执行…', '');
      await sleep(560);
      if (!state.running) return;
      if (node.type === 'review' || node.approval) {
        node.status = 'waiting';
        state.pendingApproval = true;
        state.approvalNodeId = node.id;
        pushLog(node.label, '等待人工评审；请填写意见后通过或驳回', 'warn');
        state.currentRun.startedAt = state.currentRun.startedAt || Date.now();
        state.activities.unshift({ text: (state.currentRun.id) + ' 进入人工评审，等待何豪审批', time: '刚刚', type: 'vermilion' });
        syncActiveRun();
        if (state.view === 'builder') renderBuilder(); else renderDashboard();
        updateApprovalPanel();
        toast('运行已暂停，等待人工评审');
        return;
      }
      node.status = 'success';
      pushLog(node.label, '完成 · ' + (node.sub || '已输出结果'), 'ok');
      state.currentRun.index++;
      syncActiveRun();
      if (state.view === 'builder') renderBuilder(); else renderDashboard();
      await sleep(180);
    }
  }
  async function approveRun() {
    if (!state.pendingApproval) return;
    if (state.apiOnline && state.currentRun) {
      var apiInput = $('#approvalComment');
      var apiComment = apiInput ? apiInput.value.trim() : '';
      try {
        var apiRes = await fetch('/api/runs/' + encodeURIComponent(state.currentRun.id) + '/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comment: apiComment }) });
        var apiData = await apiRes.json();
        if (!apiRes.ok) throw new Error(apiData.error || '审批失败');
        state.pendingApproval = false; state.approvalNodeId = null;
        if (apiInput) apiInput.value = '';
        updateApprovalPanel();
        applyServerRun(apiData.run);
        pollServerRun(apiData.run.id);
      } catch (err) { toast('审批失败：' + err.message, 'warn'); }
      return;
    }
    var node = nodeById(state.approvalNodeId);
    var input = $('#approvalComment');
    var comment = input ? input.value.trim() : '';
    var decisionComment = comment || '同意';
    state.pendingApproval = false;
    state.approvalNodeId = null;
    if (node) node.status = 'success';
    if (state.currentRun) state.currentRun.approval = { decision: 'approved', comment: decisionComment, by: '何豪', at: formatTime(Date.now()) };
    pushLog(node ? node.label : '人工评审', '审批通过 · 何豪 · 意见：' + decisionComment, 'ok');
    state.audit.unshift({ time: formatTime(Date.now()), text: '何豪 通过人工评审 · 意见：' + decisionComment, type: '审批' });
    if (input) input.value = '';
    updateApprovalPanel();
    if (state.currentRun) state.currentRun.index++;
    if (state.view === 'builder') renderBuilder(); else renderDashboard();
    processRun();
  }
  async function rejectRun() {
    if (!state.pendingApproval) return;
    if (state.apiOnline && state.currentRun) {
      var apiInput = $('#approvalComment');
      var apiComment = apiInput ? apiInput.value.trim() : '';
      if (!apiComment) { toast('驳回前请填写审批意见', 'warn'); if (apiInput) apiInput.focus(); return; }
      try {
        var apiRes = await fetch('/api/runs/' + encodeURIComponent(state.currentRun.id) + '/reject', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comment: apiComment }) });
        var apiData = await apiRes.json();
        if (!apiRes.ok) throw new Error(apiData.error || '驳回失败');
        state.pendingApproval = false; state.approvalNodeId = null;
        if (apiInput) apiInput.value = '';
        updateApprovalPanel();
        applyServerRun(apiData.run);
        pollServerRun(apiData.run.id);
      } catch (err) { toast('驳回失败：' + err.message, 'warn'); }
      return;
    }
    var input = $('#approvalComment');
    var comment = input ? input.value.trim() : '';
    if (!comment) { toast('驳回前请填写审批意见'); if (input) input.focus(); return; }
    var node = nodeById(state.approvalNodeId);
    state.pendingApproval = false;
    state.approvalNodeId = null;
    if (node) node.status = 'failed';
    if (state.currentRun) state.currentRun.approval = { decision: 'rejected', comment: comment, by: '何豪', at: formatTime(Date.now()) };
    pushLog(node ? node.label : '人工评审', '审批驳回 · 何豪 · 意见：' + comment, 'err');
    state.audit.unshift({ time: formatTime(Date.now()), text: '何豪 驳回人工评审 · 意见：' + comment, type: '审批' });
    if (input) input.value = '';
    updateApprovalPanel();
    completeRun('failed');
  }
  function completeRun(status) {
    state.running = false;
    state.pendingApproval = false;
    state.stopped = status === 'stopped';
    state.lastRunStatus = status;
    if (state.elapsedTimer) { clearInterval(state.elapsedTimer); state.elapsedTimer = null; }
    var run = state.currentRun;
    if (!run) { renderBuilder(); return; }
    var duration = formatElapsed(Date.now() - (run.startedAt || Date.now()));
    var order = run.order || topoOrder();
    var steps = order.map(function (id) {
      var n = nodeById(id);
      return { label: n ? n.label : id, status: n ? (n.status === 'success' ? 'done' : n.status === 'failed' ? 'fail' : n.status === 'waiting' ? 'wait' : 'todo') : 'todo', note: n ? (n.status === 'success' ? '完成' : n.status === 'failed' ? '未通过' : '未执行') : '' };
    });
    var doneCount = steps.filter(function (s) { return s.status === 'done'; }).length;
    var progress = status === 'success' ? 100 : Math.round(doneCount / Math.max(1, steps.length) * 100);
    var artifactList = makeArtifacts(status, run.approval || null);
    if (status === 'success') pushLog('SYSTEM', '运行成功 · 全部节点完成 · 耗时 ' + duration, 'ok');
    else if (status === 'stopped') pushLog('SYSTEM', '运行已停止 · 已保留运行记录', 'warn');
    else pushLog('SYSTEM', '运行失败 · 已在失败节点终止 · 耗时 ' + duration, 'err');
    run.status = status;
    run.progress = progress;
    run.duration = duration;
    run.steps = steps;
    run.logs = state.logs.slice();
    run.artifacts = artifactList;
    run.approval = run.approval || null;
    run.time = '刚刚';
    run.pipeline = run.pipeline || state.pipeline.name;
    run.version = run.version || state.pipeline.version;
    state.runs = state.runs.filter(function (r) { return r !== run && r.id !== run.id; });
    state.runs.unshift(run);
    state.currentRun = run;
    state.artifacts = artifactList;
    state.activities.unshift({ text: run.id + (status === 'success' ? ' 运行成功，耗时 ' + duration : status === 'stopped' ? ' 已由何豪停止' : ' 运行失败，已通知负责人'), time: '刚刚', type: status === 'success' ? 'jade' : 'vermilion' });
    state.audit.unshift({ time: formatTime(Date.now()), text: '运行 ' + run.id + ' ' + (status === 'success' ? '成功' : status === 'stopped' ? '由何豪停止' : '失败') + ' · 耗时 ' + duration, type: '运行' });
    if (state.view === 'builder') renderBuilder(); else renderDashboard();
    renderDashboard();
    renderRuns();
    toast(status === 'success' ? '流水线运行成功，已记录到运行中心' : status === 'stopped' ? '运行已停止，已保留记录' : '流水线运行失败，请查看运行日志');
  }
  async function stopRun() {
    if (!state.running) return;
    if (state.apiOnline && state.currentRun) {
      try {
        var apiRes = await fetch('/api/runs/' + encodeURIComponent(state.currentRun.id) + '/stop', { method: 'POST' });
        var apiData = await apiRes.json();
        if (!apiRes.ok) throw new Error(apiData.error || '停止失败');
        state.pendingApproval = false; state.approvalNodeId = null;
        updateApprovalPanel();
        applyServerRun(apiData.run);
        pollServerRun(apiData.run.id);
      } catch (err) { toast('停止失败：' + err.message, 'warn'); }
      return;
    }
    state.nodes.forEach(function (n) { if (n.status === 'running' || n.status === 'waiting') n.status = 'idle'; });
    state.pendingApproval = false;
    state.approvalNodeId = null;
    updateApprovalPanel();
    completeRun('stopped');
  }

  /* ---------- 运行恢复、运行中心 ---------- */
  function logsFromRun(r) {
    var logs = [];
    (r.steps || []).forEach(function (s) {
      if (s.status === 'done') logs.push({ time: '—', node: s.label, msg: '完成 · ' + (s.note || ''), kind: 'ok' });
      if (s.status === 'wait') logs.push({ time: '—', node: s.label, msg: '等待人工评审', kind: 'warn' });
      if (s.status === 'fail') logs.push({ time: '—', node: s.label, msg: '失败 · ' + (s.note || ''), kind: 'err' });
    });
    return logs;
  }
  function resumeWaitingRun(id) {
    if (state.apiOnline) {
      fetch('/api/runs/' + encodeURIComponent(id), { cache: 'no-store' }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
        if (!res.ok) throw new Error(res.data.error || '读取运行失败');
        var apiRun = res.data;
        if (apiRun.status !== 'waiting') { toast('该运行当前不在等待审批状态', 'warn'); return; }
        if (apiRun.pipelineSnapshot) {
          state.pipeline.name = apiRun.pipelineSnapshot.name;
          state.pipeline.version = apiRun.pipelineSnapshot.version;
          if (apiRun.pipelineSnapshot.id) state.pipeline.id = apiRun.pipelineSnapshot.id;
          state.nodes = JSON.parse(JSON.stringify(apiRun.pipelineSnapshot.nodes));
          state.edges = JSON.parse(JSON.stringify(apiRun.pipelineSnapshot.edges));
        }
        closeModal();
        state.currentRun = apiRun;
        state.runs = state.runs.filter(function (r) { return r.id !== apiRun.id; });
        state.runs.unshift(apiRun);
        applyServerRun(apiRun);
        switchView('builder');
        renderBuilder();
        updateApprovalPanel();
        pollServerRun(apiRun.id);
      }).catch(function (err) { toast('恢复审批失败：' + err.message, 'warn'); });
      return;
    }
    var run = state.runs.find(function (r) { return r.id === id; });
    if (!run) return;
    if (state.running || state.pendingApproval) { closeModal(); switchView('builder'); toast('已有运行在等待处理', 'warn'); return; }
    if (run.pipeline !== state.pipeline.name) {
      resetDefaultPipeline();
      if (run.pipeline !== state.pipeline.name) { toast('该运行属于「' + run.pipeline + '」，当前服务仅能恢复默认流水线的审批', 'warn'); return; }
    }
    var order = topoOrder();
    var waitIdx = order.findIndex(function (nid) { var n = nodeById(nid); return n && (n.type === 'review' || n.approval); });
    if (waitIdx < 0) { toast('当前流水线没有人工审批节点', 'warn'); return; }
    order.forEach(function (nid, i) { var n = nodeById(nid); if (n) n.status = i < waitIdx ? 'success' : (i === waitIdx ? 'waiting' : 'idle'); });
    run.order = order;
    run.index = waitIdx;
    run.startedAt = Date.now() - 138000;
    run.approval = run.approval || null;
    state.currentRun = run;
    state.running = true;
    state.pendingApproval = true;
    state.stopped = false;
    state.approvalNodeId = order[waitIdx];
    state.logs = (run.logs && run.logs.length ? run.logs.slice() : logsFromRun(run));
    state.artifacts = [];
    state.consoleTab = 'logs';
    state.selection = { kind: null, id: null };
    state.connectingFrom = null;
    closeModal();
    switchView('builder');
    renderBuilder();
    updateApprovalPanel();
    toast('已恢复到 ' + run.id + ' 的待审批状态');
  }
  function runFiltersHtml() {
    var items = [{ id: 'all', label: '全部' }, { id: 'success', label: '成功' }, { id: 'failed', label: '失败' }, { id: 'waiting', label: '等待审批' }, { id: 'stopped', label: '已停止' }];
    return items.map(function (it) { return '<button class="filter-btn ' + (state.runFilter === it.id ? 'active' : '') + '" type="button" data-filter-run="' + it.id + '">' + it.label + '</button>'; }).join('');
  }
  function renderRuns() {
    syncActiveRun();
    $('#runFilters').innerHTML = runFiltersHtml();
    var list = state.runs.filter(function (r) { return state.runFilter === 'all' || r.status === state.runFilter; });
    $('#runsBody').innerHTML = list.length ? list.map(function (r) {
      return '<tr data-action="view-run" data-id="' + esc(r.id) + '"><td><span class="run-id">' + esc(r.id) + '</span></td><td><span class="run-pipe"><b>' + esc(r.pipeline) + '</b><small>' + esc(r.version || '—') + ' · ' + r.steps.length + ' 个步骤</small></span></td><td>' + esc(r.trigger) + '</td><td><span class="run-status ' + statusClass(r.status) + '">' + statusLabel(r.status) + '</span></td><td>' + esc(r.duration) + '</td><td><div class="progress-mini"><span class="progress-track"><span style="width:' + r.progress + '%"></span></span><small>' + r.progress + '%</small></div></td><td style="color:var(--muted)">' + esc(r.time) + '</td><td><button class="table-action" type="button">查看</button></td></tr>';
    }).join('') : '<tr><td colspan="8" style="padding:26px;text-align:center;color:var(--muted)">没有符合筛选条件的运行记录</td></tr>';
  }
  function openRunDetail(id) {
    var r = state.runs.find(function (x) { return x.id === id; }); if (!r) return;
    if (!r.logs || !r.logs.length) r.logs = logsFromRun(r);
    if ((!r.artifacts || !r.artifacts.length) && r.status === 'success') r.artifacts = makeArtifacts('success', r.approval);
    var timeline = r.steps.map(function (s) {
      return '<li class="' + (s.status === 'done' ? 'done' : s.status === 'wait' ? 'wait' : s.status === 'fail' ? 'fail' : '') + '"><b>' + esc(s.label) + '</b><small>' + esc(s.note || '') + '</small></li>';
    }).join('');
    var approvalHtml = r.approval ? '<h4>审批记录</h4><div class="modal-section"><b>' + (r.approval.decision === 'approved' ? '通过' : '驳回') + ' · ' + esc(r.approval.by) + '</b><p>' + esc(r.approval.comment) + ' · ' + esc(r.approval.at) + '</p></div>' : '';
    var artifactHtml = r.artifacts && r.artifacts.length ? '<h4>运行产物</h4><div class="modal-section"><p>' + r.artifacts.map(function (a) { return esc(a.label) + '：' + esc(a.value); }).join('<br>') + '</p></div>' : '';
    var logHtml = r.logs && r.logs.length ? '<h4>关键日志</h4><div class="modal-section" style="font-family:var(--font-mono);font-size:10.5px;line-height:1.7;white-space:pre-wrap">' + esc(r.logs.slice(-8).map(function (l) { return l.time + ' [' + l.node + '] ' + l.msg; }).join('\n')) + '</div>' : '';
    openModal(r.id + ' · ' + r.pipeline, '状态：' + statusLabel(r.status) + ' · 耗时 ' + r.duration + ' · 触发：' + r.trigger + ' · 版本 ' + (r.version || '—'),
      '<div class="modal-section"><div class="progress-mini"><span class="progress-track"><span style="width:' + r.progress + '%"></span></span><small>' + r.progress + '%</small></div></div><h4>节点轨迹</h4><ul class="timeline">' + timeline + '</ul>' + approvalHtml + artifactHtml + logHtml +
      '<div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">关闭</button>' + (r.status === 'waiting' ? '<button class="btn primary" type="button" data-action="resume-run" data-id="' + esc(r.id) + '">去处理审批</button>' : '<button class="btn primary" type="button" data-action="rerun" data-id="' + esc(r.id) + '">重新运行</button>') + '</div>');
  }
  function rerunRun(id) {
    var r = state.runs.find(function (x) { return x.id === id; });
    if (!r) return;
    closeModal();
    if (r.status === 'waiting') { resumeWaitingRun(id); return; }
    if (r.pipeline !== state.pipeline.name) { toast('该运行属于「' + r.pipeline + '」，请先切换到对应流水线再重跑', 'warn'); return; }
    if (r.version && r.version !== state.pipeline.version) toast('重跑使用当前草稿版本 ' + state.pipeline.version + '（原运行 ' + r.version + '）', 'warn');
    switchView('builder');
    startRun(r.id);
  }

  /* ---------- 能力中心 ---------- */
  function agentFiltersHtml() {
    var items = [{ id: 'all', label: '全部' }, { id: 'planning', label: '规划' }, { id: 'research', label: '研究' }, { id: 'build', label: '开发' }, { id: 'review', label: '评审' }, { id: 'release', label: '发布与护栏' }];
    return items.map(function (it) { return '<button class="filter-btn ' + (state.agentFilter === it.id ? 'active' : '') + '" type="button" data-filter-agent="' + it.id + '">' + it.label + '</button>'; }).join('');
  }
  function renderAgents() {
    $('#agentFilters').innerHTML = agentFiltersHtml();
    var list = state.agents.filter(function (a) { return state.agentFilter === 'all' || a.category === state.agentFilter; });
    $('#agentCount').textContent = list.length + ' 个 Agent · 共 ' + state.agents.length + ' 个';
    $('#agentGrid').innerHTML = list.map(function (a) {
      return '<article class="agent-card"><div class="ac-head"><span class="ac-avatar" style="background:' + a.bg + ';color:' + a.color + '">' + a.initials + '</span><div class="ac-name"><b>' + esc(a.name) + '</b><small>' + esc(a.role) + '</small></div><span class="status-pill ' + a.status + '">' + (a.status === 'online' ? '在线' : a.status === 'busy' ? '运行中' : '离线') + '</span></div><p class="agent-desc">' + esc(a.desc) + '</p><div class="agent-meta"><div><b>' + esc(a.success) + '</b><span>成功率</span></div><div><b>' + esc(a.avg) + '</b><span>平均耗时</span></div><div><b>' + a.runs + '</b><span>运行次数</span></div></div><div class="chips" style="margin-bottom:7px">' + a.skills.map(function (s) { return '<span class="chip indigo">' + esc(s) + '</span>'; }).join('') + '</div><div class="ac-foot"><span class="model-tag">' + esc(a.model) + '</span><button class="link-btn" type="button" data-action="agent-detail" data-id="' + a.id + '">查看配置 ' + icon('arrow') + '</button></div></article>';
    }).join('');
    $('#skillGrid').innerHTML = state.skills.map(function (s) {
      return '<div class="skill-card"><div class="sc-top"><b>' + esc(s.name) + '</b><span class="tag">' + esc(s.type) + '</span></div><p>' + esc(s.desc) + '</p><div class="sc-meta">' + s.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div></div>';
    }).join('');
  }
  function openAgentDetail(id) {
    var a = state.agents.find(function (x) { return x.id === id; }); if (!a) return;
    openModal(a.name + ' · ' + a.role, a.model + ' · 成功率 ' + a.success + ' · 平均 ' + a.avg,
      '<div class="modal-section"><b>职责描述</b><p>' + esc(a.desc) + '</p></div><h4>Skills</h4><div class="chips">' + a.skills.map(function (s) { return '<span class="chip indigo">' + esc(s) + '</span>'; }).join('') + '</div><h4>工具与记忆</h4><p>工具：' + a.tools.map(esc).join(' · ') + '<br>记忆：项目上下文 / 历史运行摘要 / 角色规则。</p><h4>角色提示词（摘要）</h4><div class="modal-section"><p>' + esc(a.prompt) + '</p></div><h4>护栏</h4><div class="modal-section"><p>' + esc(a.guardrails) + '</p></div><div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">关闭</button><button class="btn primary" type="button" data-action="agent-test" data-id="' + a.id + '">运行一次测试</button></div>');
  }
  function openNewAgentModal() {
    openModal('新建 Agent', '定义职责、模型、Skills 与护栏；创建后可被流水线节点引用。',
      '<form id="newAgentForm"><div class="form-grid"><div class="field full"><label>名称</label><input name="name" required placeholder="例如：DataAnalyst" maxlength="24"></div><div class="field"><label>角色</label><input name="role" required placeholder="例如：数据分析 Agent" maxlength="28"></div><div class="field"><label>模型</label><select name="model"><option>gpt-5.2</option><option>gpt-5.2-code</option><option>gpt-5.2-mini</option></select></div><div class="field full"><label>职责描述</label><textarea name="desc" rows="3" placeholder="它负责什么、输出什么" required></textarea></div><div class="field full"><label>Skills（逗号分隔）</label><input name="skills" placeholder="需求拆解, 数据分析, 报告"></div><div class="field full"><label>护栏</label><input name="guardrails" placeholder="例如：需人工确认后发布"></div></div><div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">取消</button><button class="btn primary" type="submit">创建 Agent</button></div></form>');
    var form = $('#newAgentForm');
    if (form) form.addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(form); var name = String(fd.get('name') || '').trim(); if (!name) return;
      var agentData = { name: name, role: String(fd.get('role') || '通用 Agent'), initials: name.slice(0, 2).toUpperCase(), color: '#2B3590', bg: '#ECECFA', status: 'online', category: 'build', model: String(fd.get('model') || 'gpt-5.2'), desc: String(fd.get('desc') || ''), skills: String(fd.get('skills') || '通用任务').split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean), tools: ['kb', 'docs'], success: '—', avg: '—', runs: 0, prompt: '按职责完成分配的任务，输出结构化结果。', guardrails: String(fd.get('guardrails') || '默认护栏') };
      if (state.apiOnline) {
        fetch('/api/agents', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(agentData) }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
          if (!res.ok) throw new Error(res.data.error || '创建失败');
          state.agents = res.data.agents;
          closeModal(); renderAgents(); renderDashboard();
          toast('已创建 Agent 并保存到服务：' + name);
        }).catch(function (err) { toast('创建 Agent 失败：' + err.message, 'warn'); });
        return;
      }
      state.agents.unshift(agentData);
      closeModal(); renderAgents(); toast('已创建 Agent：' + name);
    });
  }

  /* ---------- MCP 管理 ---------- */
  function renderMCP() {
    var grid = $('#mcpGrid'); if (!grid) return;
    if ($('#mcpCount')) $('#mcpCount').textContent = state.mcpServers.length + ' 个服务 · 本地 MCP 管理模块';
    grid.innerHTML = state.mcpServers.map(function (s) {
      var tools = state.mcpTools[s.id];
      var tested = s.lastTest ? (s.lastTest.ok ? '<span class="tag jade">连接正常 · ' + s.lastTest.toolCount + ' 个工具</span>' : '<span class="tag vermilion">连接失败</span>') : '<span class="tag">未测试</span>';
      var enabled = s.enabled !== false;
      return '<article class="mcp-card"><div class="mcp-head"><span class="pipe-icon">' + icon('link') + '</span><div><b>' + esc(s.name) + '</b><small>' + esc(s.id) + ' · ' + esc(s.transport || 'stdio') + ' · ' + esc(s.source || 'custom') + '</small></div>' + (enabled ? '<span class="tag jade">已启用</span>' : '<span class="tag">已停用</span>') + '</div>' +
        '<p>' + esc(s.description || '') + '</p>' +
        '<div class="mcp-cmd"><code>' + esc([s.command || '', ...(s.args || [])].join(' ')) + '</code></div>' +
        '<div class="mcp-tools">' + (tools ? tools.slice(0, 12).map(function (t) { return '<span class="tag">' + esc(t.name) + '</span>'; }).join('') : '') + '</div>' +
        '<div class="mcp-foot"><div class="chips">' + tested + '</div><div class="actions">' +
        '<button class="btn ghost sm" type="button" data-action="mcp-test" data-id="' + esc(s.id) + '">测试连接</button>' +
        '<button class="btn ghost sm" type="button" data-action="mcp-edit" data-id="' + esc(s.id) + '">编辑</button>' +
        (s.id !== 'local' ? '<button class="btn ghost sm" type="button" data-action="mcp-delete" data-id="' + esc(s.id) + '">删除</button>' : '') +
        '</div></div></article>';
    }).join('') || '<div class="empty">暂无 MCP 服务，点击右上角“新增 MCP 服务”。</div>';
  }
  async function loadMcpServers(showToast) {
    try {
      var res = await fetch('/api/mcp/servers', { cache: 'no-store' });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || '读取失败');
      state.mcpServers = data.servers || [];
      renderMCP();
      if (showToast) toast('已刷新 MCP 服务列表');
    } catch (err) { toast('读取 MCP 失败：' + err.message, 'warn'); }
  }
  function openMcpToolsModal(server, tools, ms) {
    var list = tools.length ? tools.map(function (t) { return '<div class="tool-item"><b>' + esc(t.name) + '</b><p>' + esc(t.description || '') + '</p></div>'; }).join('') : '<div class="empty">该服务没有暴露工具</div>';
    openModal(server.name + ' · 工具列表', '连接成功 · ' + tools.length + ' 个工具 · ' + ms + 'ms', '<div class="modal-section"><p>用法：流水线节点执行方式选择“MCP 工具（本地 MCP 服务）”，提示词填写 {"server":"' + esc(server.id) + '","tool":"工具名","arguments":{...}}。</p></div><div class="tool-list">' + list + '</div><div class="modal-actions"><button class="btn primary" type="button" data-close="modal">完成</button></div>');
  }
  async function testMcpServer(id) {
    var server = state.mcpServers.find(function (x) { return x.id === id; }); if (!server) return;
    toast('正在测试 ' + server.name + ' 连接…');
    try {
      var res = await fetch('/api/mcp/servers/' + encodeURIComponent(id) + '/test', { method: 'POST' });
      var data = await res.json();
      if (Array.isArray(data.servers)) state.mcpServers = data.servers;
      if (data.ok) { state.mcpTools[id] = data.tools || []; renderMCP(); openMcpToolsModal(server, data.tools || [], data.durationMs || 0); }
      else { renderMCP(); toast('连接失败：' + (data.error || '未知错误'), 'warn'); }
    } catch (err) { toast('测试失败：' + err.message, 'warn'); }
  }
  function openMcpModal(id) {
    var s = id ? state.mcpServers.find(function (x) { return x.id === id; }) : { id: '', name: '', description: '', transport: 'stdio', command: '', args: [], cwd: '', enabled: true };
    if (!s) return;
    state.mcpEditingId = id || null;
    openModal(id ? '编辑 MCP 服务' : '新增 MCP 服务', 'stdio MCP 通过 JSON-RPC 与本机进程通信；保存后可测试连接并发现工具。',
      '<form id="mcpForm"><div class="form-grid">' +
      '<div class="field"><label>名称</label><input name="name" required maxlength="40" value="' + esc(s.name || '') + '"></div>' +
      '<div class="field"><label>ID（可选）</label><input name="id" ' + (id ? 'readonly' : '') + ' maxlength="40" placeholder="例如 geolibre" value="' + esc(s.id || '') + '"></div>' +
      '<div class="field full"><label>说明</label><input name="description" maxlength="120" value="' + esc(s.description || '') + '"></div>' +
      '<div class="field"><label>传输</label><select name="transport"><option value="stdio" ' + (s.transport !== 'http' ? 'selected' : '') + '>stdio</option><option value="http" ' + (s.transport === 'http' ? 'selected' : '') + '>streamable-http（暂仅管理）</option></select></div>' +
      '<div class="field"><label>状态</label><label class="check-inline"><input type="checkbox" name="enabled" ' + (s.enabled !== false ? 'checked' : '') + '> 启用该服务</label></div>' +
      '<div class="field full"><label>命令</label><input name="command" placeholder="node / python / 可执行文件" value="' + esc(s.command || '') + '"></div>' +
      '<div class="field full"><label>参数（每行一个）</label><textarea name="args" rows="3" placeholder="server/local-mcp.mjs">' + esc((s.args || []).join('\n')) + '</textarea></div>' +
      '<div class="field full"><label>工作目录（可选）</label><input name="cwd" value="' + esc(s.cwd || '') + '"></div>' +
      '</div><div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">取消</button><button class="btn primary" type="submit">保存 MCP 服务</button></div></form>');
    var form = $('#mcpForm');
    if (form) form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var fd = new FormData(form);
      var payload = { name: String(fd.get('name') || '').trim(), description: String(fd.get('description') || ''), transport: String(fd.get('transport') || 'stdio'), command: String(fd.get('command') || ''), args: String(fd.get('args') || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean), cwd: String(fd.get('cwd') || ''), enabled: fd.get('enabled') === 'on' };
      if (!state.mcpEditingId) payload.id = String(fd.get('id') || '').trim() || undefined;
      var editId = state.mcpEditingId;
      try {
        var res = await fetch(editId ? '/api/mcp/servers/' + encodeURIComponent(editId) : '/api/mcp/servers', { method: editId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || '保存失败');
        state.mcpServers = data.servers || state.mcpServers;
        state.mcpTools = {}; state.mcpEditingId = null;
        closeModal(); renderMCP(); toast('MCP 服务已保存：' + payload.name);
      } catch (err) { toast('保存 MCP 失败：' + err.message, 'warn'); }
    });
  }
  function deleteMcpServer(id) {
    closeModal();
    fetch('/api/mcp/servers/' + encodeURIComponent(id), { method: 'DELETE' }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
      if (!res.ok) throw new Error(res.data.error || '删除失败');
      state.mcpServers = res.data.servers || state.mcpServers;
      renderMCP(); toast('MCP 服务已删除');
    }).catch(function (err) { toast('删除失败：' + err.message, 'warn'); });
  }

  /* ---------- 模板库 ---------- */
  function templateFiltersHtml() {
    var items = [{ id: 'all', label: '全部' }, { id: '编排框架', label: '编排框架' }, { id: '工程自动化', label: '工程自动化' }, { id: '文档', label: '文档' }];
    return items.map(function (it) { return '<button class="filter-btn ' + (state.templateFilter === it.id ? 'active' : '') + '" type="button" data-filter-template="' + esc(it.id) + '">' + it.label + '</button>'; }).join('');
  }
  function renderTemplates() {
    $('#templateFilters').innerHTML = templateFiltersHtml();
    var list = state.templates.filter(function (t) { return state.templateFilter === 'all' || t.category === state.templateFilter; });
    $('#templateGrid').innerHTML = list.map(function (t) {
      return '<article class="template-card"><div class="tc-top"><span class="tc-source ' + t.source + '">' + esc(t.sourceName) + '</span><span class="tag">' + esc(t.category) + '</span></div><h3>' + esc(t.name) + '</h3><p>' + esc(t.desc) + '</p><div class="tc-flow">' + t.flow.map(function (f, i) { return (i ? '<span class="tc-arrow">→</span>' : '') + '<span class="tc-node">' + esc(f) + '</span>'; }).join('') + '</div><div class="chips">' + t.tags.map(function (g) { return '<span class="tag">' + esc(g) + '</span>'; }).join('') + '</div><div class="tc-foot"><small>' + t.flow.length + ' 个节点 · 可运行</small><button class="btn soft" type="button" data-action="use-template" data-id="' + t.id + '">使用模板</button></div></article>';
    }).join('');
  }
  function templateNodes(t) {
    var typeMap = { '需求输入': 'trigger', '检索增强': 'tool', '结构化解析': 'parse', '方案生成': 'plan', '人工确认': 'review', '任务派发': 'trigger', '研究 Agent': 'agent', '分析 Agent': 'agent', '写作 Agent': 'agent', '自动复核': 'test', '代码输入': 'trigger', '评审 Agent': 'review', '修复 Agent': 'agent', '讨论收敛': 'merge', '工单接收': 'trigger', '意图识别': 'parse', 'Handoff 路由': 'plan', '处理 Agent': 'agent', '结果校验': 'test', '文档输入': 'trigger', '知识检索': 'tool', '问答生成': 'agent', '引用校验': 'test', '发布输出': 'release', 'Webhook 触发': 'trigger', '告警分类': 'parse', '知识匹配': 'tool', '自动处置': 'agent', '通知/升级': 'release', '手动触发': 'trigger', '执行 Shell 命令': 'tool', 'HTTP 健康检查': 'tool', 'MCP 检索需求': 'tool', 'MCP 读取片段': 'tool' };
    return t.flow.map(function (label, idx) {
      var type = typeMap[label] || (idx === 0 ? 'trigger' : 'agent');
      return { id: 'tpl-' + t.id + '-' + idx, type: type, label: label, sub: type === 'review' ? '审批后继续' : '模板节点', x: 8 + idx * 164, y: 110, status: 'idle', agent: type === 'review' ? 'Reviewer' : (type === 'trigger' ? '' : 'Builder'), model: type === 'trigger' ? '' : 'gpt-5.2', timeout: '120s', retry: true, tools: [], approval: type === 'review', prompt: (t.prompts && t.prompts[idx]) || '', action: (t.actions && t.actions[idx]) || (type === 'review' ? 'approval' : (type === 'trigger' ? 'noop' : 'llm')) };
    });
  }
  function openPipelineInfo(name, id) {
    if (state.apiOnline && id) {
      if (id === state.pipeline.id) { closeModal(); switchView('builder'); return; }
      openServerPipeline(id);
      return;
    }
    if (name === state.pipeline.name) { closeModal(); switchView('builder'); return; }
    var p = state.pipelineList.find(function (x) { return x.name === name; });
    openModal(name, p ? p.status + ' · ' + p.updated : '',
      '<div class="modal-section"><b>未连接执行服务</b><p>连接本地服务后，可在“我的流水线”中真实切换和编辑流水线。</p></div>' +
      (p ? '<div class="modal-section"><b>摘要</b><p>' + esc(p.desc) + '</p><div class="chips">' + p.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div></div>' : '') +
      '<div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">关闭</button><button class="btn primary" type="button" data-view="templates">去模板库</button></div>');
  }

  function requestNewPipeline() {
    if (state.running || state.pendingApproval) { switchView('builder'); toast('运行中不能新建流水线，请先停止或完成当前运行', 'warn'); return; }
    if (state.pipeline.dirty || state.nodes.length > 1) {
      openModal('新建流水线？', '将在服务端新建一条流水线，当前流水线保留不变。',
        '<div class="modal-section"><b>' + esc(state.pipeline.name) + '</b><p>当前流水线「' + esc(state.pipeline.name) + '」会保留；新流水线创建后自动打开。</p></div><div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">取消</button><button class="btn primary" type="button" data-action="confirm-new-pipeline">继续新建</button></div>');
      return;
    }
    doNewPipeline();
  }
  function doNewPipeline() {
    if (state.apiOnline) {
      fetch('/api/pipelines', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '未命名流水线', version: 'v0.1', desc: '新建的 Agent 流水线', tags: ['编排'], nodes: [{ id: 'trigger', type: 'trigger', label: '触发器', sub: '手动触发', x: 8, y: 110, status: 'idle', agent: '', model: '', timeout: '120s', retry: true, tools: [], approval: false, prompt: '', action: 'noop' }], edges: [] }) }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
        if (!res.ok) throw new Error(res.data.error || '新建失败');
        applyPipelineBundle(res.data);
        switchView('builder'); renderBuilder(); renderDashboard();
        toast('已新建流水线并保存到服务，请添加节点并用端口连线');
      }).catch(function (err) { toast('新建流水线失败：' + err.message, 'warn'); });
      return;
    }
    state.pipeline.name = '未命名流水线'; state.pipeline.version = 'v0.1'; state.pipeline.dirty = true;
    state.nodes = [{ id: 'trigger', type: 'trigger', label: '触发器', sub: '手动触发', x: 8, y: 110, status: 'idle', agent: '', model: '', timeout: '120s', retry: true, tools: [], approval: false, prompt: '', action: 'noop' }];
    state.edges = []; state.selection = { kind: null, id: null }; state.connectingFrom = null; state.logs = []; state.artifacts = []; state.consoleTab = 'logs'; resetStatuses();
    switchView('builder'); renderBuilder(); toast('已新建空白流水线，请添加节点并用端口连线');
  }

  function requestUseTemplate(id) {
    if (state.running || state.pendingApproval) { switchView('builder'); toast('运行中不能套用模板，请先停止或完成当前运行', 'warn'); return; }
    var t = state.templates.find(function (x) { return x.id === id; }); if (!t) return;
    if (state.pipeline.dirty || state.nodes.length > 1) {
      openModal('从模板新建流水线？', '将在服务端创建一条基于该模板的新流水线（v1.0 草稿），当前流水线保留不变。',
        '<div class="modal-section"><b>' + esc(t.name) + '</b><p>' + esc(t.desc) + '<br>当前流水线「' + esc(state.pipeline.name) + '」保留不变，新流水线将通过模板创建。</p></div><div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">取消</button><button class="btn primary" type="button" data-action="confirm-use-template" data-id="' + esc(t.id) + '">继续套用</button></div>');
      return;
    }
    doUseTemplate(id);
  }
  function doUseTemplate(id) {
    var t = state.templates.find(function (x) { return x.id === id; }); if (!t) return;
    var nodes = templateNodes(t);
    var edges = nodes.slice(1).map(function (n, i) { return { id: 'e' + i, from: nodes[i].id, to: n.id }; });
    if (state.apiOnline) {
      fetch('/api/pipelines', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: t.name, version: 'v1.0', desc: t.desc, tags: t.tags, nodes: nodes, edges: edges }) }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
        if (!res.ok) throw new Error(res.data.error || '套用模板失败');
        applyPipelineBundle(res.data);
        switchView('builder'); renderBuilder(); renderDashboard();
        toast('已从模板创建流水线并保存：' + t.name);
      }).catch(function (err) { toast('套用模板失败：' + err.message, 'warn'); });
      return;
    }
    state.nodes = nodes;
    state.edges = edges;
    state.pipeline.name = t.name; state.pipeline.version = 'v1.0'; state.pipeline.dirty = true;
    state.selection = { kind: null, id: null }; state.connectingFrom = null;
    state.logs = []; state.artifacts = []; state.consoleTab = 'logs';
    resetStatuses();
    switchView('builder'); renderBuilder();
    toast('已套用模板：' + t.name + '，当前为草稿');
  }

  /* ---------- 发布治理 ---------- */
  function renderGovernance() {
    $('#versionList').innerHTML = state.versions.map(function (v) {
      var action = v.current ? '<span class="save-state">当前生效版本</span>' : '<button class="link-btn" type="button" data-action="rollback-version" data-version="' + esc(v.version) + '">回滚到此版本</button>';
      return '<div class="version-item"><span class="version-dot ' + (v.current ? '' : 'old') + '"></span><div class="version-main"><div class="version-top"><b>' + esc(v.version) + '</b>' + (v.current ? '<span class="tag jade">当前版本</span>' : '') + '<small>' + esc(v.date) + ' · ' + esc(v.author) + '</small></div><p>' + esc(v.note) + '</p>' + action + '</div></div>';
    }).join('');
    $('#guardrailList').innerHTML = state.guardrails.map(function (g) {
      var locked = g.id === 'g3';
      return '<div class="checkline"><span>' + esc(g.title) + '<small>' + esc(g.desc) + (locked ? '（强制开启，不可绕过）' : '') + '</small></span><label class="switch"><input type="checkbox" data-guardrail="' + g.id + '" ' + ((g.on || locked) ? 'checked' : '') + ' ' + (locked ? 'disabled' : '') + '><span></span></label></div>';
    }).join('');
    $('#auditList').innerHTML = state.audit.map(function (a) {
      return '<div class="audit-item"><span class="audit-time">' + esc(a.time) + '</span><div>' + esc(a.text) + '</div></div>';
    }).join('');
  }
  function publishVersion() {
    if (state.running || state.pendingApproval) { switchView('builder'); toast('运行中不能发布版本，请先停止或完成当前运行', 'warn'); return; }
    var v = validatePipeline();
    if (v.errors.length) { switchView('builder'); toast('发布前请先修复：' + v.errors[0], 'warn'); return; }
    if (state.apiOnline) {
      fetch('/api/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pipelineId: state.pipeline.id, pipeline: state.pipeline, nodes: state.nodes, edges: state.edges }) }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
        if (!res.ok) throw new Error(res.data.error || '发布失败');
        state.pipeline = Object.assign({}, state.pipeline, res.data.pipeline);
        state.versions = res.data.versions;
        state.audit = res.data.audit;
        if (Array.isArray(res.data.pipelines)) state.pipelines = res.data.pipelines;
        state.pipeline.dirty = false;
        renderGovernance();
        if (state.view === 'builder') renderBuilder();
        renderDashboard();
        toast('已发布 ' + res.data.version + '，版本快照与服务端审计已更新');
      }).catch(function (err) { toast('发布失败：' + err.message, 'warn'); });
      return;
    }
    var nv = nextVersion(state.pipeline.version);
    state.versions.forEach(function (x) { x.current = false; });
    state.versions.unshift({
      version: nv, date: '2026-12-14',
      note: '发布流水线「' + state.pipeline.name + '」：' + state.nodes.length + ' 个节点、' + state.edges.length + ' 条连线、' + state.nodes.filter(function (n) { return n.type === 'review' || n.approval; }).length + ' 个人工审批门。',
      author: '何豪', current: true,
      snapshot: { name: state.pipeline.name, nodes: JSON.parse(JSON.stringify(state.nodes)), edges: JSON.parse(JSON.stringify(state.edges)) }
    });
    state.pipeline.version = nv;
    state.pipeline.dirty = false;
    state.audit.unshift({ time: formatTime(Date.now()), text: '何豪 发布了 ' + nv + ' · ' + state.pipeline.name, type: '发布' });
    state.activities.unshift({ text: '流水线已发布 ' + nv + ' · ' + state.pipeline.name, time: '刚刚', type: 'jade' });
    renderGovernance();
    if (state.view === 'builder') renderBuilder();
    renderDashboard();
    toast('已发布 ' + nv + '，版本记录与审计已更新');
  }
  function rollbackVersion(version) {
    if (state.running || state.pendingApproval) { switchView('builder'); toast('运行中不能回滚版本，请先停止或完成当前运行', 'warn'); return; }
    var v = state.versions.find(function (x) { return x.version === version && x.snapshot; });
    if (!v || !v.snapshot) { toast('该历史版本没有可回滚快照（仅本次会话发布的版本支持回滚）', 'warn'); return; }
    openModal('回滚到 ' + version + '？', '将用该版本快照替换当前画布；当前未发布草稿会被覆盖。',
      '<div class="modal-section"><b>' + esc(version) + ' · ' + esc(v.snapshot.name) + '</b><p>' + v.snapshot.nodes.length + ' 个节点、' + v.snapshot.edges.length + ' 条连线。回滚后会写入审计记录。</p></div><div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">取消</button><button class="btn primary" type="button" data-action="confirm-rollback" data-version="' + esc(version) + '">确认回滚</button></div>');
  }
  function confirmRollback(version) {
    if (state.apiOnline) {
      fetch('/api/rollback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pipelineId: state.pipeline.id, version: version }) }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
        if (!res.ok) throw new Error(res.data.error || '回滚失败');
        applyPipelineBundle(res.data);
        closeModal(); renderGovernance(); if (state.view === 'builder') renderBuilder(); renderDashboard();
        toast('已回滚到 ' + version + ' 并写入服务端审计');
      }).catch(function (err) { toast('回滚失败：' + err.message, 'warn'); });
      return;
    }
    var v = state.versions.find(function (x) { return x.version === version && x.snapshot; });
    if (!v) { closeModal(); toast('快照不存在', 'warn'); return; }
    state.nodes = JSON.parse(JSON.stringify(v.snapshot.nodes));
    state.edges = JSON.parse(JSON.stringify(v.snapshot.edges));
    state.pipeline.name = v.snapshot.name;
    state.pipeline.version = version;
    state.pipeline.dirty = false;
    state.selection = { kind: null, id: null };
    state.connectingFrom = null;
    state.versions.forEach(function (x) { x.current = x.version === version; });
    state.audit.unshift({ time: formatTime(Date.now()), text: '何豪 回滚到 ' + version + ' · ' + v.snapshot.name, type: '回滚' });
    state.activities.unshift({ text: '何豪 将流水线回滚到 ' + version, time: '刚刚', type: 'gold' });
    closeModal();
    renderGovernance();
    if (state.view === 'builder') renderBuilder();
    renderDashboard();
    toast('已回滚到 ' + version);
  }
  function openSettings() {
    var p = state.pipeline;
    openModal('流水线设置', '影响运行与发布的全局设置（原型内存态）',
      '<div class="form-grid">' +
      '<div class="field"><label>触发方式</label><select id="setTrigger">' + ['手动 / Webhook', '仅手动', '定时'].map(function (t) { return '<option ' + (p.trigger === t ? 'selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>并发度</label><select id="setConcurrency">' + ['1 并发', '3 并发', '5 并发'].map(function (t) { return '<option ' + (p.concurrency === t ? 'selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>交付 SLA</label><select id="setSla">' + ['5 分钟', '10 分钟', '30 分钟'].map(function (t) { return '<option ' + (p.sla === t ? 'selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>失败策略</label><select id="setRetry">' + ['不重试，直接失败', '失败重试 1 次', '失败重试 2 次'].map(function (t) { return '<option ' + (p.retry === t ? 'selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
      '<div class="field full"><label>运行环境</label><select id="setEnv">' + ['生产环境', '预发环境', '隔离验证环境'].map(function (t) { return '<option ' + (p.env === t ? 'selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
      '</div><div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">取消</button><button class="btn primary" type="button" data-action="save-settings">保存设置</button></div>');
  }

  /* ---------- 命令面板 ---------- */
  function openCommand() {
    var items = [
      { view: 'dashboard', label: '总览', hint: '运行态势与待决策' }, { view: 'builder', label: '编排台', hint: '节点、连线与运行' },
      { view: 'runs', label: '运行中心', hint: '运行记录与轨迹' }, { view: 'agents', label: '能力中心', hint: 'Agent 与 Skills' },
      { view: 'templates', label: '模板库', hint: '开源范式模板' }, { view: 'governance', label: '发布治理', hint: '版本、护栏与审计' }
    ];
    openModal('快速跳转', '输入关键词搜索模块或操作；按 Esc 关闭',
      '<input class="cmd-input" id="cmdInput" placeholder="搜索模块，例如：编排、运行、治理…" autocomplete="off"><div class="cmd-list" id="cmdList">' +
      items.map(function (it) { return '<button class="cmd-item" type="button" data-cmd-view="' + it.view + '"><span>' + it.label + '</span><small>' + it.hint + '</small></button>'; }).join('') +
      '<button class="cmd-item" type="button" data-cmd-action="run"><span>运行当前流水线</span><small>action</small></button><button class="cmd-item" type="button" data-cmd-action="new-pipeline"><span>新建流水线</span><small>action</small></button></div>');
    var input = $('#cmdInput');
    if (input) { input.focus(); input.addEventListener('input', function () { var q = input.value.trim().toLowerCase(); $all('#cmdList .cmd-item').forEach(function (btn) { btn.style.display = btn.textContent.toLowerCase().indexOf(q) >= 0 || !q ? '' : 'none'; }); }); }
  }

  /* ---------- 事件 ---------- */
  document.addEventListener('click', function (e) {
    var close = e.target.closest ? e.target.closest('[data-close="modal"]') : null;
    if (close) { closeModal(); return; }
    var viewBtn = e.target.closest ? e.target.closest('[data-view]') : null;
    if (viewBtn) { switchView(viewBtn.dataset.view); return; }
    var actionEl = e.target.closest ? e.target.closest('[data-action]') : null;
    if (actionEl) {
      var action = actionEl.dataset.action;
      if (action === 'mcp-refresh') { loadMcpServers(true); return; }
      if (action === 'mcp-import-dsh') {
        fetch('/api/mcp/import-dsh', { method: 'POST' }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); }).then(function (res) {
          if (!res.ok) throw new Error(res.data.error || '导入失败');
          state.mcpServers = res.data.servers || state.mcpServers;
          renderMCP(); toast('已从 DSH 导入 ' + res.data.imported + ' 个本地 MCP 服务');
        }).catch(function (err) { toast('导入失败：' + err.message, 'warn'); });
        return;
      }
      if (action === 'mcp-new') { openMcpModal(null); return; }
      if (action === 'mcp-edit') { openMcpModal(actionEl.dataset.id); return; }
      if (action === 'mcp-test') { testMcpServer(actionEl.dataset.id); return; }
      if (action === 'mcp-delete') {
        var ms = state.mcpServers.find(function (x) { return x.id === actionEl.dataset.id; });
        openModal('删除 MCP 服务？', '删除后流水线节点将无法再调用该服务。', '<div class="modal-section"><b>' + esc(ms ? ms.name : '') + '</b><p>配置从 data/mcp-servers.json 中移除，不影响 DSH 自身的 MCP 配置。</p></div><div class="modal-actions"><button class="btn ghost" type="button" data-close="modal">取消</button><button class="btn primary" type="button" data-action="confirm-mcp-delete" data-id="' + esc(actionEl.dataset.id) + '">确认删除</button></div>');
        return;
      }
      if (action === 'confirm-mcp-delete') { deleteMcpServer(actionEl.dataset.id); return; }
      if (action === 'toast') { toast(actionEl.dataset.msg || '操作已完成'); return; }
      if (action === 'new-pipeline') { requestNewPipeline(); return; }
      if (action === 'confirm-new-pipeline') { closeModal(); doNewPipeline(); return; }
      if (action === 'run-now') { if (state.view !== 'builder') switchView('builder'); startRun(); return; }
      if (action === 'save-draft') { saveDraft(); return; }
      if (action === 'publish') { publishVersion(); return; }
      if (action === 'delete-selection') { deleteSelection(); return; }
      if (action === 'confirm-delete-selection') { confirmDeleteSelection(); return; }
      if (action === 'agent-detail') { openAgentDetail(actionEl.dataset.id); return; }
      if (action === 'agent-test') { closeModal(); toast('已发送测试运行，结果将写入运行中心'); return; }
      if (action === 'new-agent') { openNewAgentModal(); return; }
      if (action === 'view-run') { openRunDetail(actionEl.dataset.id); return; }
      if (action === 'resume-run') { resumeWaitingRun(actionEl.dataset.id); return; }
      if (action === 'rerun') { rerunRun(actionEl.dataset.id); return; }
      if (action === 'use-template') { requestUseTemplate(actionEl.dataset.id); return; }
      if (action === 'confirm-use-template') { var tplId = actionEl.dataset.id; closeModal(); doUseTemplate(tplId); return; }
      if (action === 'open-settings') { if (state.running || state.pendingApproval) { toast('运行中不能修改流水线设置', 'warn'); return; } openSettings(); return; }
      if (action === 'open-pipeline') { openPipelineInfo(actionEl.dataset.name, actionEl.dataset.id); return; }
      if (action === 'rollback-version') { rollbackVersion(actionEl.dataset.version); return; }
      if (action === 'confirm-rollback') { confirmRollback(actionEl.dataset.version); return; }
      if (action === 'save-node-config') { markDirty(); toast('节点配置已保存到草稿'); return; }
      if (action === 'save-settings') {
        if (state.running || state.pendingApproval) { closeModal(); toast('运行中不能修改流水线设置', 'warn'); return; }
        state.pipeline.trigger = $('#setTrigger').value; state.pipeline.concurrency = $('#setConcurrency').value; state.pipeline.sla = $('#setSla').value; state.pipeline.retry = $('#setRetry').value; state.pipeline.env = $('#setEnv').value;
        state.pipeline.dirty = true; closeModal(); if (state.view === 'builder') renderBuilderMeta(); toast('流水线设置已保存'); return;
      }
    }
    var addBtn = e.target.closest ? e.target.closest('[data-add-node]') : null;
    if (addBtn) { addNode(addBtn.dataset.addNode); return; }
    var filterAgent = e.target.closest ? e.target.closest('[data-filter-agent]') : null;
    if (filterAgent) { state.agentFilter = filterAgent.dataset.filterAgent; renderAgents(); return; }
    var filterRun = e.target.closest ? e.target.closest('[data-filter-run]') : null;
    if (filterRun) { state.runFilter = filterRun.dataset.filterRun; renderRuns(); return; }
    var filterTpl = e.target.closest ? e.target.closest('[data-filter-template]') : null;
    if (filterTpl) { state.templateFilter = filterTpl.dataset.filterTemplate; renderTemplates(); return; }
    var cmdView = e.target.closest ? e.target.closest('[data-cmd-view]') : null;
    if (cmdView) { closeModal(); switchView(cmdView.dataset.cmdView); return; }
    var cmdAction = e.target.closest ? e.target.closest('[data-cmd-action]') : null;
    if (cmdAction) {
      closeModal();
      if (cmdAction.dataset.cmdAction === 'run') { switchView('builder'); startRun(); }
      if (cmdAction.dataset.cmdAction === 'new-pipeline') { switchView('dashboard'); document.querySelector('[data-action="new-pipeline"]').click(); }
      return;
    }
    var consoleTab = e.target.closest ? e.target.closest('[data-console-tab]') : null;
    if (consoleTab) { state.consoleTab = consoleTab.dataset.consoleTab; renderConsole(); return; }
    // 点击画布空白：取消选择 / 取消连线
    if (e.target && (e.target.id === 'canvasViewport' || e.target.id === 'canvasStage' || e.target.id === 'edgeLayer')) {
      if (state.connectingFrom){ cancelConnect(); return; }
      state.selection = { kind: null, id: null }; updateNodeSelection(); drawEdges(); renderInspector(); return;
    }
  });
  document.addEventListener('change', function (e) {
    var g = e.target && e.target.dataset ? e.target.dataset.guardrail : null;
    if (g) {
      var item = state.guardrails.find(function (x) { return x.id === g; });
      if (g === 'g3') { e.target.checked = true; toast('人工审批门为强制护栏，不可关闭', 'warn'); return; }
      if (item) item.on = e.target.checked;
      if (item) state.audit.unshift({ time: formatTime(Date.now()), text: '何豪 ' + (e.target.checked ? '开启' : '关闭') + '护栏：' + item.title, type: '配置' });
      if (state.apiOnline) fetch('/api/guardrails/' + encodeURIComponent(g), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: e.target.checked }) }).catch(function () {});
      renderGovernance();
      toast((e.target.checked ? '已开启：' : '已关闭：') + (item ? item.title : '护栏'));
    }
  });
  document.addEventListener('keydown', function (e) {
    var tag = (document.activeElement || {}).tagName || '';
    var editing = /INPUT|TEXTAREA|SELECT/.test(tag);
    if (e.key === 'Escape') {
      if (!$('#modalRoot').hidden) { closeModal(); return; }
      if (cancelConnect()) return;
      if (state.selection.kind) { state.selection = { kind: null, id: null }; updateNodeSelection(); drawEdges(); renderInspector(); return; }
    }
    if (e.key === 'Tab' && !$('#modalRoot').hidden) {
      var focusables = $all('#modalRoot button, #modalRoot input, #modalRoot select, #modalRoot textarea, #modalRoot [href]').filter(function (el) { return !el.disabled && el.offsetParent !== null; });
      if (focusables.length) {
        var first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !editing && $('#modalRoot').hidden && state.view === 'builder') {
      if (state.selection.kind) { e.preventDefault(); deleteSelection(); }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if ($('#modalRoot').hidden) openCommand(); else closeModal();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      if (state.view === 'builder') { e.preventDefault(); startRun(); }
    }
    if (e.key === '/' && $('#modalRoot').hidden && !editing) { e.preventDefault(); openCommand(); }
  });
  $('#openCommand').addEventListener('click', openCommand);
  $('#notifyBtn').addEventListener('click', function () { toast('1 项人工审批等待处理 · 2 条运行完成'); });
  $('#workspaceBtn').addEventListener('click', function () { toast('当前工作区：平台应用事业部 · 生产工作区'); });
  $('#builderRunBtn').addEventListener('click', function () { startRun(); });
  $('#approveBtn').addEventListener('click', approveRun);
  $('#rejectBtn').addEventListener('click', rejectRun);
  $('#stopRunBtn').addEventListener('click', stopRun);
  $('#clearLogBtn').addEventListener('click', function () { state.logs = []; renderConsole(); updateRunButtons(); });
  $('#modalRoot').addEventListener('click', function (e) { if (e.target.dataset && e.target.dataset.close === 'modal') closeModal(); });
  window.addEventListener('hashchange', function () {
    var v = location.hash.replace('#', '');
    if (!VIEW_TITLES[v]) { history.replaceState(null, '', '#dashboard'); v = 'dashboard'; }
    if (state.view !== v) switchView(v, true);
  });

  /* ---------- 初始化 ---------- */
  renderDashboard();
  renderBuilder();
  renderAgents();
  renderRuns();
  renderTemplates();
  renderGovernance();
  var initialView = location.hash.replace('#', '');
  switchView(VIEW_TITLES[initialView] ? initialView : 'dashboard', true);
  loadServerState();
})();
