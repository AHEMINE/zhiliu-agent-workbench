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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const publicDir = path.join(rootDir, "public", "zhiliu");
const dataDir = path.join(rootDir, "data");
const dbFile = path.join(dataDir, "zhiliu-db.json");
const port = Number(process.env.PORT || 4173);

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
  waitingSeed.pipelineSnapshot = { name: db.pipeline.name, version: db.pipeline.version, nodes: deepClone(db.nodes), edges: deepClone(db.edges) };
  waitingSeed.logs = waitingSeed.logs && waitingSeed.logs.length ? waitingSeed.logs : [
    { time: "23:51:40", node: "需求触发", msg: "完成 · Webhook 已接收", kind: "ok" },
    { time: "23:51:41", node: "需求解析", msg: "完成 · 结构化完成", kind: "ok" },
    { time: "23:51:42", node: "方案规划", msg: "完成 · 9 个任务已拆分", kind: "ok" },
    { time: "23:51:43", node: "人工评审", msg: "等待人工评审；请填写意见后通过或驳回", kind: "warn" }
  ];
  saveDb();
}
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
async function executeMcpNode(run, node) {
  let cfg;
  try { cfg = JSON.parse(String(node.prompt || "").trim()); } catch { throw new Error('MCP 节点提示词必须是 JSON，例如 {"server":"local","tool":"project_search","arguments":{"query":"数据血缘"}}'); }
  if (!cfg || !cfg.tool) throw new Error("MCP 节点缺少 tool 字段");
  const text = await callMcpTool(cfg.server || "local", cfg.tool, cfg.arguments || {});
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
      json(res, 200, { pipeline: db.pipeline, nodes: db.nodes, edges: db.edges, runs: db.runs, versions: db.versions, guardrails: db.guardrails, audit: db.audit, todayRuns: db.todayRuns, runSeq: db.runSeq });
      return;
    }
    if (pathname === "/api/pipeline" && req.method === "PUT") {
      const body = await readBody(req);
      db.pipeline = { ...db.pipeline, ...(body.pipeline || {}) };
      db.nodes = body.nodes || db.nodes;
      db.edges = body.edges || db.edges;
      db.audit.unshift({ time: nowTime(), text: "何豪 保存草稿 · " + db.pipeline.name, type: "配置" });
      saveDb();
      json(res, 200, { ok: true, pipeline: db.pipeline, nodes: db.nodes, edges: db.edges });
      return;
    }
    if (pathname === "/api/runs" && req.method === "POST") {
      const body = await readBody(req);
      const nodes = body.nodes || db.nodes, edges = body.edges || db.edges, pipeline = body.pipeline || db.pipeline;
      const errors = validatePipeline(nodes, edges);
      if (errors.length) { json(res, 400, { error: errors[0], errors }); return; }
      const order = topoOrder(nodes, edges);
      const run = {
        id: "RUN-" + db.runSeq, pipeline: pipeline.name, version: pipeline.version, trigger: body.sourceRunId ? "重跑 " + body.sourceRunId : "手动",
        status: "running", duration: "0s", progress: 0, time: "刚刚", approval: null, approvalNodeId: null,
        steps: order.map((id) => { const n = nodes.find((x) => x.id === id); return { nodeId: id, label: n ? n.label : id, status: "todo", note: "未执行" }; }),
        logs: [], artifacts: [], pipelineSnapshot: { name: pipeline.name, version: pipeline.version, nodes: deepClone(nodes), edges: deepClone(edges) },
        order, index: 0, startedAt: Date.now(), guardrails: Array.isArray(body.guardrails) ? body.guardrails : []
      };
      db.runSeq++;
      db.todayRuns++;
      db.runs.forEach((r) => { if (r.status === "waiting" && r.pipeline === run.pipeline) { r.status = "stopped"; r.time = "刚刚"; r.steps = (r.steps || []).map((s) => s.status === "wait" ? { ...s, status: "todo", note: "已被新运行取代" } : s); } });
      db.runs.unshift(run);
      db.audit.unshift({ time: nowTime(), text: "何豪 启动运行 " + run.id + " · " + pipeline.name, type: "运行" });
      saveDb();
      json(res, 200, { run, todayRuns: db.todayRuns });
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
      const nodes = body.nodes || db.nodes, edges = body.edges || db.edges, pipeline = body.pipeline || db.pipeline;
      const errors = validatePipeline(nodes, edges);
      if (errors.length) { json(res, 400, { error: errors[0], errors }); return; }
      const nv = nextVersion(pipeline.version);
      db.versions.forEach((x) => { x.current = false; });
      db.versions.unshift({ version: nv, date: new Date().toISOString().slice(0, 10), note: "发布流水线「" + pipeline.name + "」：" + nodes.length + " 个节点、" + edges.length + " 条连线。", author: "何豪", current: true, snapshot: { name: pipeline.name, nodes: deepClone(nodes), edges: deepClone(edges) } });
      db.pipeline = { ...pipeline, version: nv };
      db.nodes = nodes;
      db.edges = edges;
      db.audit.unshift({ time: nowTime(), text: "何豪 发布了 " + nv + " · " + pipeline.name, type: "发布" });
      saveDb();
      json(res, 200, { version: nv, pipeline: db.pipeline, versions: db.versions, audit: db.audit });
      return;
    }
    if (pathname === "/api/rollback" && req.method === "POST") {
      const body = await readBody(req);
      const v = db.versions.find((x) => x.version === body.version && x.snapshot);
      if (!v) { json(res, 400, { error: "该版本没有快照" }); return; }
      db.nodes = deepClone(v.snapshot.nodes);
      db.edges = deepClone(v.snapshot.edges);
      db.pipeline = { ...db.pipeline, name: v.snapshot.name, version: v.version };
      db.versions.forEach((x) => { x.current = x.version === v.version; });
      db.audit.unshift({ time: nowTime(), text: "何豪 回滚到 " + v.version + " · " + v.snapshot.name, type: "回滚" });
      saveDb();
      json(res, 200, { pipeline: db.pipeline, nodes: db.nodes, edges: db.edges, versions: db.versions, audit: db.audit });
      return;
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
