/*
 * @Description: 织流本地执行服务：托管工作台静态资源，提供流水线持久化、真实节点执行（Shell / HTTP / LLM / 人工确认）、运行审批与版本治理 API
 * @Author: hehao
 * @Date: 2026-12-15 00:10:00
 * @LastEditors: hehao
 * @LastEditTime: 2026-12-15 00:10:00
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exec, spawn } from "node:child_process";
import { seed } from "../server/seed.mjs";
import os from "node:os";
import { createMcpManager } from "../server/mcp-manager.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const publicDir = path.join(rootDir, "public", "zhiliu");
const dataDir = path.join(rootDir, "data");
const dbFile = path.join(dataDir, "zhiliu-db.json");
const port = Number(process.env.PORT || 4173);
const mcp = createMcpManager({ rootDir, dataDir, projectRoot: process.env.ZHILIU_PROJECT_ROOT || rootDir });

function deepClone(value) { return JSON.parse(JSON.stringify(value)); }
function saveDb() { fs.writeFileSync(dbFile, JSON.stringify(db, null, 2), "utf8"); }
fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(dbFile)) {
  const initial = deepClone(seed);
  fs.writeFileSync(dbFile, JSON.stringify(initial, null, 2), "utf8");
}
let db = JSON.parse(fs.readFileSync(dbFile, "utf8"));
// 旧种子中 RUN-1047 没有快照时补默认快照，保证人工审批可真实恢复
const waitingSeed = db.runs.find((r) => r.id === "RUN-1047");
if (waitingSeed && !waitingSeed.pipelineSnapshot) {
  waitingSeed.pipelineSnapshot = { id: db.activePipelineId || "pl-zhiliu", name: db.pipeline.name, version: db.pipeline.version, nodes: deepClone(db.nodes), edges: deepClone(db.edges) };
  waitingSeed.logs = waitingSeed.logs && waitingSeed.logs.length ? waitingSeed.logs : [
    { time: "23:51:40", node: "需求触发", msg: "完成 · Webhook 已接收", kind: "ok" },
    { time: "23:51:41", node: "需求解析", msg: "完成 · 结构化完成", kind: "ok" },
    { time: "23:51:42", node: "方案规划", msg: "完成 · 9 个任务已拆分", kind: "ok" },
    { time: "23:51:43", node: "人工评审", msg: "等待人工评审；请填写意见后通过或驳回", kind: "warn" }
  ];
  saveDb();
}
function makePipeFromFlow(id, name, desc, tags, version, flow) {
  const nodes = flow.map((f, i) => ({
    id: id + "-n" + i, type: f.type, label: f.label, sub: f.sub || "流水线节点",
    x: 8 + i * 164, y: 110, status: "idle",
    agent: f.type === "review" ? "Reviewer" : (f.type === "trigger" ? "" : "Builder"),
    model: f.type === "trigger" ? "" : "gpt-5.2", timeout: "120s", retry: true, tools: [],
    approval: f.type === "review", prompt: f.prompt || "",
    action: f.action || (f.type === "review" ? "approval" : f.type === "trigger" ? "noop" : "llm")
  }));
  return {
    id, name, version: version || "v1.0", desc, tags, status: "已发布", updated: "刚刚", dirty: false,
    trigger: "手动", concurrency: "3 并发", sla: "10 分钟", retry: "失败重试 2 次", env: "生产环境",
    nodes, edges: nodes.slice(1).map((n, i) => ({ id: id + "-e" + i, from: nodes[i].id, to: n.id }))
  };
}
function activePipeline() { return db.pipelines.find((p) => p.id === db.activePipelineId) || db.pipelines[0]; }
function pipelineSummary(p) { return { id: p.id, name: p.name, desc: p.desc, tags: p.tags || [], status: p.status || "草稿", updated: p.updated || "刚刚", version: p.version, nodeCount: (p.nodes || []).length, edgeCount: (p.edges || []).length }; }
function syncActive() {
  const p = activePipeline(); if (!p) return;
  db.pipeline = { id: p.id, name: p.name, version: p.version, desc: p.desc, tags: p.tags || [], trigger: p.trigger, concurrency: p.concurrency, sla: p.sla, retry: p.retry, env: p.env };
  db.nodes = p.nodes; db.edges = p.edges;
}
function versionsFor(pipelineId) { return db.versions.filter((v) => v.pipelineId === pipelineId); }
// 多流水线迁移：把历史单流水线升级为可切换的真实流水线集合
if (!Array.isArray(db.pipelines) || !db.pipelines.length) {
  const base = { id: "pl-zhiliu", name: db.pipeline.name, version: db.pipeline.version, desc: "需求解析、并行开发、自动测试与人工评审发布", tags: ["编排", "人工门"], status: "运行中", updated: "2 分钟前", dirty: false, trigger: db.pipeline.trigger, concurrency: db.pipeline.concurrency, sla: db.pipeline.sla, retry: db.pipeline.retry, env: db.pipeline.env, nodes: deepClone(db.nodes), edges: deepClone(db.edges) };
  const p2 = makePipeFromFlow("pl-doc-review", "文档审查与修订 · 三阶段", "读取文档、规则检查、内容一致性检查与人工确认", ["文档", "规则"], "v1.2", [
    { type: "trigger", label: "文档输入" }, { type: "tool", label: "格式规则检查", action: "shell", prompt: "node --version" },
    { type: "agent", label: "内容一致性检查", action: "llm", prompt: "检查文档内容一致性并列出问题。" }, { type: "review", label: "人工确认" }, { type: "release", label: "发布输出", action: "noop" }
  ]);
  const p3 = makePipeFromFlow("pl-code-review", "代码评审与修复建议", "评审 Agent 与修复 Agent 协作，人工确认后给出修复建议", ["代码", "评审"], "v1.4", [
    { type: "trigger", label: "代码输入" }, { type: "agent", label: "评审 Agent", action: "llm", prompt: "评审变更并列出阻断问题与建议。" },
    { type: "agent", label: "修复 Agent", action: "llm", prompt: "根据评审意见给出修复建议。" }, { type: "review", label: "人工确认" }
  ]);
  const p4 = makePipeFromFlow("pl-kb-qa", "知识库问答 · 文档发布", "通过本地 MCP 检索真实项目文档，生成问答并在人工确认后发布", ["RAG", "MCP"], "v2.0", [
    { type: "trigger", label: "文档输入" }, { type: "tool", label: "知识检索", action: "mcp", prompt: '{"server":"local","tool":"project_search","arguments":{"query":"数据血缘","max_results":6}}' },
    { type: "agent", label: "问答生成", action: "llm", prompt: "基于检索结果生成可追溯的中文回答。" }, { type: "review", label: "人工确认" }, { type: "release", label: "发布输出", action: "noop" }
  ]);
  db.pipelines = [base, p2, p3, p4];
  db.activePipelineId = base.id;
}
if (!Array.isArray(db.agents) || !db.agents.length) db.agents = deepClone(seed.agents || []);
db.versions.forEach((v) => { if (!v.pipelineId) v.pipelineId = db.activePipelineId || "pl-zhiliu"; });
syncActive();
saveDb();
function nowTime() { return new Date().toLocaleTimeString("zh-CN", { hour12: false }); }
function formatElapsed(ms) { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60) + "s"; }
function json(res, code, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => { chunks.push(c); if (chunks.reduce((n, b) => n + b.length, 0) > 1024 * 1024) reject(new Error("请求体过大")); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(new Error("请求体不是合法 JSON")); } });
    req.on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ---------- 图校验与拓扑排序 ---------- */
function topoOrder(nodes, edges) {
  const indeg = new Map(), adj = new Map();
  nodes.forEach((n) => { indeg.set(n.id, 0); adj.set(n.id, []); });
  edges.forEach((e) => { if (adj.has(e.from) && indeg.has(e.to)) { adj.get(e.from).push(e.to); indeg.set(e.to, indeg.get(e.to) + 1); } });
  const q = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const out = [];
  while (q.length) { const id = q.shift(); out.push(id); (adj.get(id) || []).forEach((to) => { indeg.set(to, indeg.get(to) - 1); if (indeg.get(to) === 0) q.push(to); }); }
  return out;
}
function validatePipeline(nodes, edges) {
  const errors = [];
  if (!Array.isArray(nodes) || !nodes.length) errors.push("画布为空，请先添加节点");
  if (!Array.isArray(edges)) edges = [];
  if (!nodes.some((n) => n.type === "trigger")) errors.push("缺少触发器节点");
  if (nodes.length > 0 && nodes.length < 2) errors.push("至少需要 2 个节点才能形成流水线");
  nodes.forEach((n) => { if (n.type !== "trigger" && !edges.some((e) => e.to === n.id)) errors.push("「" + n.label + "」没有输入连线"); });
  if (topoOrder(nodes, edges).length < nodes.length) errors.push("连线存在环路，请调整连接");
  if (!nodes.some((n) => n.type === "review" || n.approval)) errors.push("缺少人工审批门：请配置人工评审节点或开启节点审批开关");
  return errors;
}
function nextVersion(v) { const m = /^v(\d+)\.(\d+)/.exec(String(v || "v1.0")); return m ? "v" + m[1] + "." + (Number(m[2]) + 1) : "v1.1"; }

/* ---------- 运行执行 ---------- */
function appendLog(run, node, msg, kind) {
  run.logs = run.logs || [];
  run.logs.push({ time: nowTime(), node, msg, kind: kind || "" });
  if (run.logs.length > 300) run.logs = run.logs.slice(-300);
}
function updateRunProgress(run) {
  const steps = run.steps || [];
  const done = steps.filter((s) => s.status === "done").length;
  run.progress = run.status === "success" ? 100 : Math.round(done / Math.max(1, steps.length) * 100);
  if (run.startedAt) run.duration = formatElapsed(Date.now() - run.startedAt);
  run.time = "刚刚";
}
function finishRun(run, status) {
  run.status = status;
  run.finishedAt = Date.now();
  run.approvalNodeId = null;
  updateRunProgress(run);
  appendLog(run, "SYSTEM", status === "success" ? "运行成功 · 全部节点完成 · 耗时 " + run.duration : status === "stopped" ? "运行已停止 · 已保留运行记录" : "运行失败 · 已在失败节点终止 · 耗时 " + run.duration, status === "success" ? "ok" : status === "stopped" ? "warn" : "err");
  db.audit.unshift({ time: nowTime(), text: "运行 " + run.id + (status === "success" ? " 成功" : status === "stopped" ? " 已停止" : " 失败") + " · 耗时 " + run.duration, type: "运行" });
  notifyDsBot(run, "织流运行 " + run.id + " " + (status === "success" ? "成功" : status === "stopped" ? "已停止" : "失败") + " · " + run.pipeline);
  notifyDshBot(run, "织流运行 " + run.id + " " + (status === "success" ? "成功" : status === "stopped" ? "已停止" : "失败") + " · " + run.pipeline);
  saveDb();
}

function loadMcpConfig() {
  const projectRoot = process.env.ZHILIU_PROJECT_ROOT || rootDir;
  const fallback = {
    local: {
      command: process.execPath,
      args: [path.join(rootDir, "server", "local-mcp.mjs"), projectRoot],
      cwd: rootDir,
      env: { ...process.env, ZHILIU_PROJECT_ROOT: projectRoot }
    }
  };
  if (!process.env.MCP_SERVERS) return fallback;
  try { return { ...fallback, ...JSON.parse(process.env.MCP_SERVERS) }; } catch { return fallback; }
}
function callMcpTool(serverName, tool, args) {
  const servers = loadMcpConfig();
  const cfg = servers[serverName || "local"];
  if (!cfg) return Promise.reject(new Error("未找到 MCP 服务配置：" + (serverName || "local")));
  return new Promise((resolve, reject) => {
    const child = spawn(cfg.command, cfg.args || [], { cwd: cfg.cwd || rootDir, env: { ...(cfg.env || {}), ...process.env }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let buf = "", stderr = "", settled = false, initialized = false;
    const timer = setTimeout(() => finish(new Error("MCP 调用超时（20s）")), 20000);
    function finish(err, val) {
      if (settled) return;
      settled = true; clearTimeout(timer);
      try { child.kill(); } catch {}
      if (err) reject(err); else resolve(val);
    }
    function send(obj) { try { child.stdin.write(JSON.stringify(obj) + "\n"); } catch (err) { finish(new Error("MCP 写入失败：" + err.message)); } }
    function onLine(line) {
      if (!line.trim()) return;
      let msg; try { msg = JSON.parse(line); } catch { return; }
      if (msg.id === 1) {
        initialized = true;
        send({ jsonrpc: "2.0", method: "notifications/initialized" });
        send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: tool, arguments: args || {} } });
      } else if (msg.id === 2) {
        if (msg.error) { finish(new Error(msg.error.message || "MCP 工具调用失败")); return; }
        let text = "";
        const content = msg.result && msg.result.content;
        if (Array.isArray(content)) text = content.map((c) => c.text || "").join("\n");
        else text = JSON.stringify(msg.result || {});
        if (msg.result && msg.result.isError) finish(new Error(text || "MCP 工具返回错误")); else finish(null, text);
      }
    }
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); onLine(line); } });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (err) => finish(new Error("MCP 启动失败：" + err.message)));
    child.on("exit", (code) => { if (!settled && !initialized) finish(new Error("MCP 服务退出（" + code + "）" + (stderr ? "：" + stderr.slice(0, 150) : ""))); });
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "zhiliu", version: "0.1.0" } } });
  });
}
function readDshDeepseekKey() {
  try {
    const file = process.env.DSH_CREDENTIALS_FILE || path.join(os.homedir(), ".dsh", ".credentials.yaml");
    const text = fs.readFileSync(file, "utf8");
    const m = /^\s+DEEPSEEK_API_KEY:\s*(\S+)\s*$/m.exec(text);
    return m ? m[1].replace(/^['\"]|['\"]$/g, "") : "";
  } catch { return ""; }
}
function dshBotSessionId() {
  if (process.env.DSH_BOT_SESSION_ID) return process.env.DSH_BOT_SESSION_ID;
  try {
    const st = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".dsh", "bot", "state.json"), "utf8"));
    return (st.mainBotIds && st.mainBotIds[0]) || Object.keys(st.bots || {})[0] || "";
  } catch { return ""; }
}
async function executeDshAgentNode(run, node) {
  const prompt = [String(node.prompt || "").trim(), "节点：" + node.label, "上游输出：" + (run.logs || []).slice(-3).map((l) => l.msg).join(" | ")].filter(Boolean).join("\n") || "请处理当前任务并给出结果。";
  const profile = process.env.DSH_AGENT_PROFILE || "headless";
  const args = ["--profile", profile];
  const patch = process.env.DSH_AGENT_PATCH || path.join(rootDir, "dsh", "zhiliu-agent.patch.yml");
  if (patch && fs.existsSync(patch)) args.push("--patch", patch);
  args.push("--permission-mode", process.env.DSH_AGENT_PERMISSION_MODE || "read-only", prompt);
  const env = { ...process.env };
  if (!env.DEEPSEEK_API_KEY) { const key = readDshDeepseekKey(); if (key) env.DEEPSEEK_API_KEY = key; }
  const command = process.env.DSH_AGENT_COMMAND || "dsh";
  const timeout = Number(process.env.DSH_AGENT_TIMEOUT_MS || 180000);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: process.env.DSH_AGENT_CWD || rootDir, env, shell: process.platform === "win32", windowsHide: true });
    let out = "", err = "";
    const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new Error("DSH Agent 调用超时（" + timeout + "ms）")); }, timeout);
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => { clearTimeout(timer); reject(new Error("DSH Agent 启动失败：" + e.message)); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) { reject(new Error("DSH Agent 调用失败（exit " + code + "）：" + ((err || out).trim().slice(0, 400) || "无输出"))); return; }
      const text = out.trim();
      resolve({ summary: "DSH Agent 完成 · " + text.length + " 字符", artifact: { label: node.label, value: text.slice(0, 160), meta: "DSH Agent · " + profile } });
    });
  });
}
async function executeDshBotNode(run, node) {
  const text = String(node.prompt || "").trim() || ("流水线「" + run.pipeline + "」节点「" + node.label + "」通知");
  const url = process.env.DSH_BOT_API_URL || "http://127.0.0.1:64487/api/bot";
  const token = process.env.DSH_WEB_TOKEN || process.env.DSH_BOT_TOKEN || "";
  const cookie = process.env.DSH_BOT_COOKIE || "";
  if (!token && !cookie) {
    if (process.env.DS_BOT_WEBHOOK_URL) return executeDsBotNode(run, node);
    throw new Error("未配置 DSH Bot 访问凭据：请设置 DSH_BOT_COOKIE（DSH Web 登录 Cookie）或 DSH_WEB_TOKEN；也可设置 DS_BOT_WEBHOOK_URL 走 Webhook");
  }
  const sessionId = dshBotSessionId();
  if (!sessionId) throw new Error("未找到 DS Bot 会话，请设置 DSH_BOT_SESSION_ID");
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  if (cookie) headers.Cookie = cookie;
  const resp = await fetch(url, { method: "POST", headers, body: JSON.stringify({ endpoint: "send", payload: { sessionId, text } }) });
  const bodyText = (await resp.text()).slice(0, 300);
  if (!resp.ok) throw new Error("DSH Bot 发送失败 HTTP " + resp.status + " · " + bodyText);
  return { summary: "DSH Bot 已发送到主 Bot 会话", artifact: { label: node.label, value: text.slice(0, 160), meta: "DSH Bot · " + sessionId.slice(0, 18) } };
}
function notifyDshBot(run, text) {
  const token = process.env.DSH_WEB_TOKEN || process.env.DSH_BOT_TOKEN || "";
  const cookie = process.env.DSH_BOT_COOKIE || "";
  if (!token && !cookie) return;
  const sessionId = dshBotSessionId(); if (!sessionId) return;
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  if (cookie) headers.Cookie = cookie;
  fetch(process.env.DSH_BOT_API_URL || "http://127.0.0.1:64487/api/bot", { method: "POST", headers, body: JSON.stringify({ endpoint: "send", payload: { sessionId, text } }) }).catch(() => {});
}
async function executeMcpNode(run, node) {
  let cfg;
  try { cfg = JSON.parse(String(node.prompt || "").trim()); } catch { throw new Error('MCP 节点提示词必须是 JSON，例如 {"server":"local","tool":"project_search","arguments":{"query":"数据血缘"}}'); }
  if (!cfg || !cfg.tool) throw new Error("MCP 节点缺少 tool 字段");
  const text = await mcp.callTool(cfg.server || "local", cfg.tool, cfg.arguments || {});
  const first = String(text || "").split(/\r?\n/).filter(Boolean)[0] || "无输出";
  return { summary: "MCP 调用成功 · " + cfg.tool + " · " + first.slice(0, 100), artifact: { label: node.label, value: first.slice(0, 160), meta: "MCP · " + (cfg.server || "local") + "/" + cfg.tool } };
}
function notifyDsBot(run, text) {
  const url = process.env.DS_BOT_WEBHOOK_URL;
  if (!url) return;
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ msgtype: "text", text: { content: text }, source: "zhiliu", pipeline: run.pipeline, run_id: run.id }) }).catch(() => {});
}
async function executeDsBotNode(run, node) {
  const url = process.env.DS_BOT_WEBHOOK_URL;
  if (!url) throw new Error("未配置 DS_BOT_WEBHOOK_URL：请设置 DS Bot Webhook 后重启服务");
  const text = String(node.prompt || "").trim() || ("流水线「" + run.pipeline + "」节点「" + node.label + "」通知");
  const resp = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ msgtype: "text", text: { content: text }, source: "zhiliu", pipeline: run.pipeline, run_id: run.id, node: node.label }) });
  if (!resp.ok) throw new Error("DS Bot 通知失败 HTTP " + resp.status);
  return { summary: "DS Bot 已通知", artifact: { label: node.label, value: text.slice(0, 160), meta: "DS Bot · HTTP " + resp.status } };
}
function executeNode(run, node) {
  const action = node.action || (node.type === "trigger" ? "noop" : "llm");
  if (action === "mcp") return executeMcpNode(run, node);
  if (action === "dsh_agent") return executeDshAgentNode(run, node);
  if (action === "dsh_bot") return executeDshBotNode(run, node);
  if (action === "ds_bot") return executeDsBotNode(run, node);
  if (action === "noop") {
    return Promise.resolve({ summary: "通过", artifact: { label: node.label, value: "通过", meta: "noop" } });
  }
  if (action === "shell") {
    const cmd = String(node.prompt || "").trim();
    if (!cmd) return Promise.reject(new Error("Shell 节点未配置命令，请在节点提示词中填写可执行命令"));
    return new Promise((resolve, reject) => {
      exec(cmd, { timeout: 60000, maxBuffer: 2 * 1024 * 1024, shell: true, windowsHide: true }, (err, stdout, stderr) => {
        if (err) { reject(new Error(((stderr || "") + " " + err.message).trim().slice(0, 300))); return; }
        const text = String(stdout || "").trim();
        resolve({
          summary: "Shell 执行成功" + (text ? " · " + text.split(/\r?\n/)[0].slice(0, 100) : ""),
          artifact: { label: node.label, value: text.slice(0, 160) || "无输出", meta: "shell · " + cmd.slice(0, 60) }
        });
      });
    });
  }
  if (action === "http") {
    let url = String(node.prompt || "").trim();
    if (!url) return Promise.reject(new Error("HTTP 节点未配置 URL，请在节点提示词中填写 URL 或 {method,url,body,headers} JSON"));
    let options = { method: "GET" };
    if (url.startsWith("{")) {
      try {
        const cfg = JSON.parse(url);
        url = cfg.url;
        options.method = cfg.method || "GET";
        if (cfg.headers) options.headers = cfg.headers;
        if (cfg.body) options.body = typeof cfg.body === "string" ? cfg.body : JSON.stringify(cfg.body);
      } catch { return Promise.reject(new Error("HTTP 节点 JSON 配置解析失败")); }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    return fetch(url, { ...options, signal: controller.signal }).then(async (resp) => {
      const text = (await resp.text()).slice(0, 2000);
      if (!resp.ok) throw new Error("HTTP " + resp.status + " · " + text.slice(0, 160));
      return { summary: "HTTP " + resp.status, artifact: { label: node.label, value: url, meta: "HTTP " + resp.status + " · " + text.length + " 字节" } };
    }).catch((err) => { throw new Error("HTTP 请求失败：" + err.message); }).finally(() => clearTimeout(timer));
  }
  if (action === "llm" || action === "ds_agent") {
    const isDs = action === "ds_agent";
    const apiKey = isDs ? (process.env.DEEPSEEK_API_KEY || process.env.DS_AGENT_API_KEY || process.env.LLM_API_KEY) : (process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY || process.env.LLM_API_KEY);
    if (!apiKey) return Promise.reject(new Error("未配置模型密钥：请设置 OPENAI_API_KEY / DEEPSEEK_API_KEY 后重启服务；也可在节点配置把执行方式改为 Shell、HTTP 或直接通过"));
    const base = (isDs ? (process.env.DS_AGENT_BASE_URL || process.env.LLM_BASE_URL || "https://api.deepseek.com/v1") : (process.env.LLM_BASE_URL || (process.env.DEEPSEEK_API_KEY && !process.env.OPENAI_API_KEY ? "https://api.deepseek.com/v1" : "https://api.openai.com/v1"))).replace(/\/$/, "");
    const model = isDs ? (process.env.DS_AGENT_MODEL || "deepseek-chat") : (process.env.LLM_MODEL || node.model || "gpt-4o-mini");
    const prompt = [node.prompt, "节点：" + node.label, "上游输出：" + (run.logs || []).slice(-3).map((l) => l.msg).join(" | ")].filter(Boolean).join("\n");
    return fetch(base + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({ model, messages: [{ role: "system", content: "你是织流流水线节点「" + node.label + "」。请输出简洁、可执行的结果。" }, { role: "user", content: prompt }] })
    }).then(async (resp) => {
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error("LLM 调用失败 HTTP " + resp.status + " · " + JSON.stringify(data).slice(0, 180));
      const content = data.choices && data.choices[0] && data.choices[0].message ? String(data.choices[0].message.content || "") : "";
      return { summary: (isDs ? "DS Agent 返回 " : "LLM 返回 ") + content.length + " 字符", artifact: { label: node.label, value: content.slice(0, 160), meta: (isDs ? "DS Agent · " : "LLM · ") + model } };
    }).catch((err) => { throw new Error(err.message); });
  }
  return Promise.reject(new Error("未知执行方式：" + action));
}

async function executeRun(run) {
  if (!run || !run.pipelineSnapshot) return;
  run.status = "running";
  run.approvalNodeId = null;
  const nodes = run.pipelineSnapshot.nodes, edges = run.pipelineSnapshot.edges;
  if (!run.order) run.order = topoOrder(nodes, edges);
  while (run.index < run.order.length) {
    if (run.stopRequested) { finishRun(run, "stopped"); return; }
    const node = nodes.find((n) => n.id === run.order[run.index]);
    if (!node) { run.index++; continue; }
    const step = run.steps.find((s) => s.nodeId === node.id);
    if (step) { step.status = "running"; step.note = "执行中"; }
    appendLog(run, node.label, "开始执行…", "");
    updateRunProgress(run);
    saveDb();
    await sleep(180);
    if (run.stopRequested) { if (step) { step.status = "todo"; step.note = "已停止"; } finishRun(run, "stopped"); return; }
    if (node.type === "review" || node.action === "approval") {
      if (step) { step.status = "wait"; step.note = "等待人工审批"; }
      run.status = "waiting";
      run.approvalNodeId = node.id;
      appendLog(run, node.label, "等待人工评审；请填写意见后通过或驳回", "warn");
      notifyDsBot(run, "织流运行 " + run.id + " 等待人工审批：" + node.label + " · " + run.pipeline);
      notifyDshBot(run, "织流运行 " + run.id + " 等待人工审批：" + node.label + " · " + run.pipeline);
      updateRunProgress(run);
      saveDb();
      return;
    }
    try {
      const out = await executeNode(run, node);
      if (step) { step.status = "done"; step.note = out.summary; }
      appendLog(run, node.label, "完成 · " + out.summary, "ok");
      if (out.artifact) { run.artifacts = run.artifacts || []; run.artifacts.push(out.artifact); }
      run.index++;
      updateRunProgress(run);
      saveDb();
    } catch (err) {
      if (run.stopRequested) { if (step) { step.status = "todo"; step.note = "已停止"; } finishRun(run, "stopped"); return; }
      if (step) { step.status = "fail"; step.note = err.message; }
      appendLog(run, node.label, "失败 · " + err.message, "err");
      finishRun(run, "failed");
      return;
    }
    await sleep(80);
  }
  finishRun(run, "success");
}

/* ---------- HTTP 路由 ---------- */
function staticFile(res, urlPath) {
  let rel = urlPath.replace(/^\/zhiliu\/?/, "").replace(/^\/+/, "") || "index.html";
  const file = path.resolve(publicDir, rel);
  if (!file.startsWith(publicDir)) { res.writeHead(403); res.end("Forbidden"); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("Not found"); return; }
    const ext = path.extname(file);
    const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };
    res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = decodeURIComponent(url.pathname);
  if (!pathname.startsWith("/api/")) { if (req.method === "GET") staticFile(res, pathname); else { res.writeHead(405); res.end(); } return; }
  try {
    if (pathname === "/api/bootstrap" && req.method === "GET") {
      syncActive(); const ap = activePipeline();
      json(res, 200, { activePipelineId: ap.id, pipelines: db.pipelines.map(pipelineSummary), agents: db.agents, pipeline: db.pipeline, nodes: db.nodes, edges: db.edges, versions: versionsFor(ap.id), runs: db.runs, guardrails: db.guardrails, audit: db.audit, todayRuns: db.todayRuns, runSeq: db.runSeq, mcpServers: mcp.list() });
      return;
    }
    if (pathname === "/api/pipeline" && req.method === "PUT") {
      const body = await readBody(req);
      const pipe = activePipeline();
      if (pipe) {
        Object.assign(pipe, body.pipeline || {});
        if (Array.isArray(body.nodes)) pipe.nodes = deepClone(body.nodes);
        if (Array.isArray(body.edges)) pipe.edges = deepClone(body.edges);
        pipe.updated = "刚刚";
      }
      syncActive();
      db.audit.unshift({ time: nowTime(), text: "何豪 保存草稿 · " + db.pipeline.name, type: "配置" });
      saveDb();
      json(res, 200, { ok: true, pipeline: db.pipeline, nodes: db.nodes, edges: db.edges, pipelines: db.pipelines.map(pipelineSummary) });
      return;
    }
    if (pathname === "/api/pipelines" && req.method === "GET") {
      json(res, 200, { pipelines: db.pipelines.map(pipelineSummary) });
      return;
    }
    if (pathname === "/api/pipelines" && req.method === "POST") {
      const body = await readBody(req);
      const id = "pl-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      let nodes = Array.isArray(body.nodes) && body.nodes.length ? deepClone(body.nodes) : [{ id: "trigger-" + id, type: "trigger", label: "触发器", sub: "手动触发", x: 8, y: 110, status: "idle", agent: "", model: "", timeout: "120s", retry: true, tools: [], approval: false, prompt: "", action: "noop" }];
      const edges = Array.isArray(body.edges) ? deepClone(body.edges) : [];
      const pipe = {
        id, name: body.name || "未命名流水线", version: body.version || "v0.1", desc: body.desc || "新建的 Agent 流水线", tags: body.tags || ["编排"], status: "草稿", updated: "刚刚", dirty: false,
        trigger: body.trigger || "手动", concurrency: body.concurrency || "3 并发", sla: body.sla || "10 分钟", retry: body.retry || "失败重试 2 次", env: body.env || "生产环境",
        nodes, edges
      };
      db.pipelines.unshift(pipe);
      db.activePipelineId = pipe.id;
      syncActive();
      db.audit.unshift({ time: nowTime(), text: "何豪 新建流水线 · " + pipe.name, type: "配置" });
      saveDb();
      json(res, 200, { pipeline: pipe, nodes: pipe.nodes, edges: pipe.edges, versions: versionsFor(pipe.id), pipelines: db.pipelines.map(pipelineSummary) });
      return;
    }
    const pipeMatch = /^\/api\/pipelines\/([^/]+)$/.exec(pathname);
    if (pipeMatch) {
      const pipe = db.pipelines.find((p) => p.id === pipeMatch[1]);
      if (!pipe) { json(res, 404, { error: "流水线不存在" }); return; }
      if (req.method === "GET") {
        if (pathname !== "/api/bootstrap") { /* no-op */ }
        json(res, 200, { pipeline: pipe, nodes: pipe.nodes, edges: pipe.edges, versions: versionsFor(pipe.id), runs: db.runs.filter((r) => r.pipelineId === pipe.id || r.pipeline === pipe.name), pipelines: db.pipelines.map(pipelineSummary) });
        return;
      }
      if (req.method === "PUT") {
        const body = await readBody(req);
        Object.assign(pipe, body.pipeline || {});
        if (Array.isArray(body.nodes)) pipe.nodes = deepClone(body.nodes);
        if (Array.isArray(body.edges)) pipe.edges = deepClone(body.edges);
        pipe.updated = "刚刚";
        db.activePipelineId = pipe.id;
        syncActive();
        db.audit.unshift({ time: nowTime(), text: "何豪 保存流水线 · " + pipe.name, type: "配置" });
        saveDb();
        json(res, 200, { ok: true, pipeline: pipe, nodes: pipe.nodes, edges: pipe.edges, versions: versionsFor(pipe.id), pipelines: db.pipelines.map(pipelineSummary) });
        return;
      }
      if (req.method === "DELETE") {
        if (db.pipelines.length <= 1) { json(res, 400, { error: "至少保留一条流水线" }); return; }
        db.pipelines = db.pipelines.filter((p) => p.id !== pipe.id);
        if (db.activePipelineId === pipe.id) db.activePipelineId = db.pipelines[0].id;
        syncActive(); saveDb();
        json(res, 200, { pipelines: db.pipelines.map(pipelineSummary), activePipelineId: db.activePipelineId });
        return;
      }
    }
    if (pathname === "/api/agents" && req.method === "POST") {
      const body = await readBody(req);
      const name = String(body.name || "").trim();
      if (!name) { json(res, 400, { error: "Agent 名称不能为空" }); return; }
      const agent = {
        id: "agent-" + Date.now(), name, role: String(body.role || "通用 Agent"), initials: name.slice(0, 2).toUpperCase(),
        color: "#2B3590", bg: "#ECECFA", status: "online", category: body.category || "build", model: body.model || "gpt-5.2",
        desc: String(body.desc || "新建 Agent"), skills: [], tools: [], success: "—", avg: "—", runs: 0, prompt: String(body.prompt || ""), guardrails: ""
      };
      db.agents.unshift(agent);
      db.audit.unshift({ time: nowTime(), text: "何豪 新建 Agent · " + agent.name, type: "配置" });
      saveDb();
      json(res, 200, { agent, agents: db.agents });
      return;
    }
    if (pathname === "/api/runs" && req.method === "POST") {
      const body = await readBody(req);
      const pipe = body.pipelineId ? db.pipelines.find((p) => p.id === body.pipelineId) : activePipeline();
      const nodes = body.nodes || (pipe && pipe.nodes) || db.nodes, edges = body.edges || (pipe && pipe.edges) || db.edges;
      const pipeline = body.pipeline || (pipe ? { id: pipe.id, name: pipe.name, version: pipe.version } : db.pipeline);
      if (pipe && Array.isArray(body.nodes)) { pipe.nodes = deepClone(body.nodes); pipe.edges = deepClone(body.edges || []); pipe.updated = "刚刚"; }
      const errors = validatePipeline(nodes, edges);
      if (errors.length) { json(res, 400, { error: errors[0], errors }); return; }
      const order = topoOrder(nodes, edges);
      const run = {
        id: "RUN-" + db.runSeq, pipelineId: pipe ? pipe.id : null, pipeline: pipeline.name, version: pipeline.version, trigger: body.sourceRunId ? "重跑 " + body.sourceRunId : "手动",
        status: "running", duration: "0s", progress: 0, time: "刚刚", approval: null, approvalNodeId: null,
        steps: order.map((id) => { const n = nodes.find((x) => x.id === id); return { nodeId: id, label: n ? n.label : id, status: "todo", note: "未执行" }; }),
        logs: [], artifacts: [], pipelineSnapshot: { id: pipe ? pipe.id : null, name: pipeline.name, version: pipeline.version, nodes: deepClone(nodes), edges: deepClone(edges) },
        order, index: 0, startedAt: Date.now(), guardrails: Array.isArray(body.guardrails) ? body.guardrails : []
      };
      db.runSeq++;
      db.todayRuns++;
      db.runs.forEach((r) => { if (r.status === "waiting" && r.pipeline === run.pipeline) { r.status = "stopped"; r.time = "刚刚"; r.steps = (r.steps || []).map((s) => s.status === "wait" ? { ...s, status: "todo", note: "已被新运行取代" } : s); } });
      db.runs.unshift(run);
      db.audit.unshift({ time: nowTime(), text: "何豪 启动运行 " + run.id + " · " + pipeline.name, type: "运行" });
      saveDb();
      json(res, 200, { run, todayRuns: db.todayRuns, pipelines: db.pipelines.map(pipelineSummary) });
      executeRun(run);
      return;
    }
    const runMatch = /^\/api\/runs\/([^/]+)(?:\/(approve|reject|stop))?$/.exec(pathname);
    if (runMatch) {
      const run = db.runs.find((r) => r.id === runMatch[1]);
      if (!run) { json(res, 404, { error: "运行不存在" }); return; }
      const action = runMatch[2];
      if (!action && req.method === "GET") { json(res, 200, run); return; }
      if (action === "approve" && req.method === "POST") {
        const body = await readBody(req);
        if (run.status !== "waiting") { json(res, 409, { error: "当前运行不在等待审批状态" }); return; }
        const comment = String(body.comment || "").trim() || "同意";
        const node = run.pipelineSnapshot.nodes.find((n) => n.id === run.approvalNodeId);
        const step = run.steps.find((s) => s.nodeId === run.approvalNodeId);
        if (step) { step.status = "done"; step.note = "何豪审批通过"; }
        run.approval = { decision: "approved", comment, by: "何豪", at: nowTime() };
        appendLog(run, node ? node.label : "人工评审", "审批通过 · 何豪 · 意见：" + comment, "ok");
        db.audit.unshift({ time: nowTime(), text: "何豪 通过人工评审 · " + run.id + " · 意见：" + comment, type: "审批" });
        run.approvalNodeId = null;
        run.index++;
        run.status = "running";
        saveDb();
        json(res, 200, { run });
        executeRun(run);
        return;
      }
      if (action === "reject" && req.method === "POST") {
        const body = await readBody(req);
        const comment = String(body.comment || "").trim();
        if (!comment) { json(res, 400, { error: "驳回前请填写审批意见" }); return; }
        if (run.status !== "waiting") { json(res, 409, { error: "当前运行不在等待审批状态" }); return; }
        const node = run.pipelineSnapshot.nodes.find((n) => n.id === run.approvalNodeId);
        const step = run.steps.find((s) => s.nodeId === run.approvalNodeId);
        if (step) { step.status = "fail"; step.note = "何豪驳回：" + comment; }
        run.approval = { decision: "rejected", comment, by: "何豪", at: nowTime() };
        appendLog(run, node ? node.label : "人工评审", "审批驳回 · 何豪 · 意见：" + comment, "err");
        db.audit.unshift({ time: nowTime(), text: "何豪 驳回人工评审 · " + run.id + " · 意见：" + comment, type: "审批" });
        finishRun(run, "failed");
        json(res, 200, { run });
        return;
      }
      if (action === "stop" && req.method === "POST") {
        run.stopRequested = true;
        if (run.status === "waiting") { const step = run.steps.find((s) => s.status === "wait"); if (step) { step.status = "todo"; step.note = "已停止"; } finishRun(run, "stopped"); }
        else if (run.status === "running") { run.status = "stopped"; saveDb(); }
        json(res, 200, { run });
        return;
      }
      json(res, 405, { error: "方法不支持" });
      return;
    }
    if (pathname === "/api/publish" && req.method === "POST") {
      const body = await readBody(req);
      const pipe = body.pipelineId ? db.pipelines.find((p) => p.id === body.pipelineId) : activePipeline();
      const nodes = body.nodes || (pipe && pipe.nodes) || db.nodes, edges = body.edges || (pipe && pipe.edges) || db.edges;
      const pipeline = body.pipeline || (pipe ? { id: pipe.id, name: pipe.name, version: pipe.version } : db.pipeline);
      const errors = validatePipeline(nodes, edges);
      if (errors.length) { json(res, 400, { error: errors[0], errors }); return; }
      const nv = nextVersion(pipeline.version);
      const pid = pipe ? pipe.id : null;
      db.versions.forEach((x) => { if (x.pipelineId === pid) x.current = false; });
      db.versions.unshift({ version: nv, pipelineId: pid, date: new Date().toISOString().slice(0, 10), note: "发布流水线「" + pipeline.name + "」：" + nodes.length + " 个节点、" + edges.length + " 条连线。", author: "何豪", current: true, snapshot: { name: pipeline.name, nodes: deepClone(nodes), edges: deepClone(edges) } });
      if (pipe) { pipe.version = nv; pipe.nodes = deepClone(nodes); pipe.edges = deepClone(edges); pipe.updated = "刚刚"; pipe.status = "已发布"; }
      if (pipe && pipe.id === db.activePipelineId) syncActive(); else syncActive();
      db.audit.unshift({ time: nowTime(), text: "何豪 发布了 " + nv + " · " + pipeline.name, type: "发布" });
      saveDb();
      json(res, 200, { version: nv, pipeline: db.pipeline, versions: versionsFor(pid), audit: db.audit, pipelines: db.pipelines.map(pipelineSummary) });
      return;
    }
    if (pathname === "/api/rollback" && req.method === "POST") {
      const body = await readBody(req);
      const pipe = body.pipelineId ? db.pipelines.find((p) => p.id === body.pipelineId) : activePipeline();
      const pid = pipe ? pipe.id : null;
      const v = db.versions.find((x) => x.version === body.version && x.snapshot && x.pipelineId === pid);
      if (!v) { json(res, 400, { error: "该版本没有快照" }); return; }
      if (pipe) { pipe.nodes = deepClone(v.snapshot.nodes); pipe.edges = deepClone(v.snapshot.edges); pipe.version = v.version; pipe.updated = "刚刚"; }
      db.versions.forEach((x) => { if (x.pipelineId === pid) x.current = x.version === v.version; });
      if (pipe && pipe.id === db.activePipelineId) syncActive(); else syncActive();
      db.audit.unshift({ time: nowTime(), text: "何豪 回滚到 " + v.version + " · " + v.snapshot.name, type: "回滚" });
      saveDb();
      json(res, 200, { pipeline: db.pipeline, nodes: db.nodes, edges: db.edges, versions: versionsFor(pid), audit: db.audit, pipelines: db.pipelines.map(pipelineSummary) });
      return;
    }
    if (pathname === "/api/mcp/servers" && req.method === "GET") {
      json(res, 200, { servers: mcp.list(), configFile: mcp.configFile, dshPatch: mcp.dshPatchPath() });
      return;
    }
    if (pathname === "/api/mcp/servers" && req.method === "POST") {
      const body = await readBody(req);
      if (!String(body.name || "").trim()) { json(res, 400, { error: "MCP 名称不能为空" }); return; }
      const server = mcp.upsert(body, body.id);
      db.audit.unshift({ time: nowTime(), text: "何豪 保存 MCP 服务 · " + server.name, type: "配置" });
      saveDb();
      json(res, 200, { server, servers: mcp.list() });
      return;
    }
    if (pathname === "/api/mcp/import-dsh" && req.method === "POST") {
      const result = mcp.importFromDsh();
      db.audit.unshift({ time: nowTime(), text: "何豪 从 DSH 导入 " + result.imported + " 个本地 MCP 服务", type: "配置" });
      saveDb();
      json(res, 200, { imported: result.imported, servers: mcp.list() });
      return;
    }
    const mcpMatch = /^\/api\/mcp\/servers\/([^/]+)(?:\/(test|call))?$/.exec(pathname);
    if (mcpMatch) {
      const id = mcpMatch[1];
      const action = mcpMatch[2];
      if (!action && req.method === "PUT") {
        const body = await readBody(req);
        const existing = mcp.get(id);
        if (!existing) { json(res, 404, { error: "MCP 服务不存在" }); return; }
        const server = mcp.upsert({ ...existing, ...body }, id);
        db.audit.unshift({ time: nowTime(), text: "何豪 更新 MCP 服务 · " + server.name, type: "配置" });
        saveDb();
        json(res, 200, { server, servers: mcp.list() });
        return;
      }
      if (!action && req.method === "DELETE") {
        try { const ok = mcp.remove(id); json(res, ok ? 200 : 404, { ok, servers: mcp.list() }); } catch (err) { json(res, 400, { error: err.message }); }
        return;
      }
      if (action === "test" && req.method === "POST") {
        try {
          const result = await mcp.probe(id);
          json(res, 200, { ...result, servers: mcp.list() });
        } catch (err) { json(res, 400, { ok: false, error: err.message, servers: mcp.list() }); }
        return;
      }
      if (action === "call" && req.method === "POST") {
        const body = await readBody(req);
        try {
          const text = await mcp.callTool(id, body.tool, body.arguments || {});
          json(res, 200, { text });
        } catch (err) { json(res, 400, { error: err.message }); }
        return;
      }
    }
    const gm = /^\/api\/guardrails\/([^/]+)$/.exec(pathname);
    if (gm && req.method === "PATCH") {
      const body = await readBody(req);
      if (gm[1] === "g3") { json(res, 400, { error: "人工审批门为强制护栏，不可关闭" }); return; }
      const g = db.guardrails.find((x) => x.id === gm[1]);
      if (!g) { json(res, 404, { error: "护栏不存在" }); return; }
      g.on = Boolean(body.on);
      db.audit.unshift({ time: nowTime(), text: "何豪 " + (g.on ? "开启" : "关闭") + "护栏：" + g.title, type: "配置" });
      saveDb();
      json(res, 200, { guardrails: db.guardrails, audit: db.audit });
      return;
    }
    json(res, 404, { error: "接口不存在" });
  } catch (err) {
    json(res, 500, { error: err.message || "服务内部错误" });
  }
});

server.listen(port, () => {
  console.log("织流本地执行服务：" + "http://127.0.0.1:" + port + "/");
  console.log("真实执行：Shell / HTTP / LLM（需模型密钥）/ 人工确认；数据文件：" + dbFile);
});
