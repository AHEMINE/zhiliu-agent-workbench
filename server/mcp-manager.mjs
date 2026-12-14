/*
 * @Description: 织流本地 MCP 管理模块：独立管理 MCP 服务器（增删改查、启停、连通性探测、工具发现与调用），支持导入 DSH 本地 MCP 配置
 * @Author: hehao
 * @Date: 2026-12-15 01:05:00
 * @LastEditors: hehao
 * @LastEditTime: 2026-12-15 01:05:00
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

function stripQuotes(value) {
  let v = String(value || "").trim();
  if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1);
  return v;
}
export function parseDshMcpServers(patchFile) {
  const result = [];
  let lines = [];
  try { lines = fs.readFileSync(patchFile, "utf8").split(/\r?\n/); } catch { return result; }
  for (let i = 0; i < lines.length; i++) {
    const start = /^\s*-\s+id:\s*(mcp-[A-Za-z0-9_-]+)\s*$/.exec(lines[i]);
    if (!start) continue;
    const block = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (/^-\s/.test(lines[j]) && !/^\s/.test(lines[j])) break;
      if (/^\s*-\s+id:\s*/.test(lines[j])) break;
      if (/^\s*-\s+name:\s*/.test(lines[j])) break;
      block.push(lines[j]);
    }
    const text = block.join("\n");
    if (!text.includes("@deepseek-ai/dsh-mcp-client")) continue;
    const serverName = stripQuotes((/serverName:\s*(.+)$/m.exec(text) || [])[1] || start[1].replace(/^mcp-/, ""));
    const transport = stripQuotes((/transport:\s*(.+)$/m.exec(text) || [])[1] || "stdio");
    const command = stripQuotes((/command:\s*(.+)$/m.exec(text) || [])[1] || "");
    const url = stripQuotes((/url:\s*(.+)$/m.exec(text) || [])[1] || "");
    const cwd = stripQuotes((/cwd:\s*(.+)$/m.exec(text) || [])[1] || "");
    const args = [];
    const argsIndex = text.indexOf("args:");
    if (argsIndex >= 0) {
      const argLines = text.slice(argsIndex).split("\n").slice(1);
      for (const line of argLines) {
        const m = /^\s+-\s+(.+)$/.exec(line);
        if (m) args.push(stripQuotes(m[1]));
        else if (line.trim() && !/^\s/.test(line)) break;
        else if (line.trim() && !/^\s+-\s+/.test(line)) { if (args.length) break; }
      }
    }
    result.push({
      id: "dsh-" + serverName.toLowerCase().replace(/[^a-z0-9_-]/g, "-"),
      name: "DSH · " + serverName,
      description: "从 DSH profile 导入的本地 MCP 服务（" + serverName + "）",
      transport, command, args, cwd, url, enabled: true, source: "dsh"
    });
  }
  return result;
}

export function createMcpManager({ rootDir, dataDir, projectRoot }) {
  const configFile = path.join(dataDir, "mcp-servers.json");
  const project = projectRoot || rootDir;
  const builtin = {
    id: "local",
    name: "织流 · 本地项目 MCP",
    description: "内置项目目录工具：project_search / project_read_file / project_list，读取真实项目文件",
    transport: "stdio",
    command: process.execPath,
    args: [path.join(rootDir, "server", "local-mcp.mjs"), project],
    cwd: rootDir,
    env: { ZHILIU_PROJECT_ROOT: project },
    enabled: true,
    source: "builtin"
  };
  fs.mkdirSync(dataDir, { recursive: true });
  let config = null;
  function dshPatchPath() {
    const base = process.env.DSH_PROFILE_DIR || path.join(os.homedir(), ".dsh", "profiles", "desktop");
    return path.join(base, "cordis.patch.yml");
  }
  function load() {
    if (config) return config;
    try { config = JSON.parse(fs.readFileSync(configFile, "utf8")); } catch { config = { servers: [builtin] }; }
    if (!config || !Array.isArray(config.servers) || !config.servers.length) config = { servers: [builtin] };
    if (!config.servers.some((s) => s.id === "local")) config.servers.unshift(builtin);
    return config;
  }
  function save() { fs.writeFileSync(configFile, JSON.stringify(load(), null, 2), "utf8"); }
  function list() { return load().servers; }
  function get(idOrName) {
    const servers = list();
    return servers.find((s) => s.id === idOrName) || servers.find((s) => s.name === idOrName) || null;
  }
  function upsert(input, id) {
    const servers = load().servers;
    const clean = {
      id: id || input.id && String(input.id).replace(/[^a-zA-Z0-9_-]/g, "-") || "mcp-" + Date.now().toString(36),
      name: String(input.name || "未命名 MCP").slice(0, 60),
      description: String(input.description || "").slice(0, 200),
      transport: input.transport === "http" ? "http" : "stdio",
      command: String(input.command || ""),
      args: Array.isArray(input.args) ? input.args.map(String) : [],
      cwd: String(input.cwd || ""),
      url: String(input.url || ""),
      env: input.env && typeof input.env === "object" ? input.env : {},
      enabled: input.enabled !== false,
      source: input.source || "custom"
    };
    const idx = servers.findIndex((s) => s.id === clean.id);
    if (idx >= 0) servers.splice(idx, 1, { ...servers[idx], ...clean, source: servers[idx].source || clean.source, lastTest: undefined });
    else servers.push(clean);
    save();
    return clean;
  }
  function remove(id) {
    const cfg = load();
    const idx = cfg.servers.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    if (id === "local") throw new Error("内置本地 MCP 不可删除");
    cfg.servers.splice(idx, 1);
    save();
    return true;
  }
  function importFromDsh() {
    const imported = parseDshMcpServers(dshPatchPath());
    const cfg = load();
    let count = 0;
    for (const s of imported) {
      const idx = cfg.servers.findIndex((x) => x.id === s.id);
      if (idx >= 0) cfg.servers.splice(idx, 1, { ...cfg.servers[idx], ...s, enabled: cfg.servers[idx].enabled !== false });
      else cfg.servers.push(s);
      count++;
    }
    save();
    return { imported: count, servers: cfg.servers };
  }

  function runStdio(server, mode, toolName, toolArgs) {
    return new Promise((resolve, reject) => {
      if (server.transport === "http") return reject(new Error("当前 MCP 管理模块仅支持 stdio 传输； HTTP MCP 可继续使用 MCP_SERVERS/外部配置"));
      if (!server.command) return reject(new Error("MCP 服务缺少 command"));
      const startedAt = Date.now();
      let child;
      try {
        child = spawn(server.command, server.args || [], {
          cwd: server.cwd || rootDir,
          env: { ...process.env, ...(server.env || {}) },
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true
        });
      } catch (err) { reject(new Error("MCP 启动失败：" + err.message)); return; }
      let buffer = "", stderr = "", settled = false, initialized = false;
      const timer = setTimeout(() => finish(new Error("MCP 超时（20s）")), 20000);
      function finish(err, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { child.kill(); } catch {}
        if (err) reject(err); else resolve(value);
      }
      function send(obj) { try { child.stdin.write(JSON.stringify(obj) + "\n"); } catch (err) { finish(new Error("MCP 写入失败：" + err.message)); } }
      function onLine(line) {
        if (!line.trim()) return;
        let msg; try { msg = JSON.parse(line); } catch { return; }
        if (msg.id === 1) {
          initialized = true;
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          if (mode === "probe") send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
          else send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: toolName, arguments: toolArgs || {} } });
        } else if (msg.id === 2) {
          if (msg.error) { finish(new Error(msg.error.message || "MCP 调用失败")); return; }
          if (mode === "probe") {
            const tools = (msg.result && msg.result.tools) || [];
            finish(null, { ok: true, tools, durationMs: Date.now() - startedAt });
          } else {
            const content = msg.result && msg.result.content;
            let text = Array.isArray(content) ? content.map((c) => c.text || "").join("\n") : JSON.stringify(msg.result || {});
            if (msg.result && msg.result.isError) finish(new Error(text || "MCP 工具返回错误")); else finish(null, { text, durationMs: Date.now() - startedAt });
          }
        }
      }
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => { buffer += chunk; let idx; while ((idx = buffer.indexOf("\n")) >= 0) { const line = buffer.slice(0, idx); buffer = buffer.slice(idx + 1); onLine(line); } });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      child.on("error", (err) => finish(new Error("MCP 启动失败：" + err.message)));
      child.on("exit", (code) => { if (!settled && !initialized) finish(new Error("MCP 服务退出（" + code + "）" + (stderr ? "：" + stderr.slice(0, 160) : ""))); });
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "zhiliu-mcp-manager", version: "1.0.0" } } });
    });
  }
  async function probe(idOrName) {
    const server = get(idOrName);
    if (!server) throw new Error("MCP 服务不存在");
    const res = await runStdio(server, "probe").catch((err) => ({ ok: false, error: err.message, tools: [], durationMs: 0 }));
    server.lastTest = { ok: res.ok, at: new Date().toISOString(), toolCount: res.tools.length, error: res.error || "" };
    save();
    return { serverId: server.id, ...res };
  }
  async function callTool(serverIdOrName, toolName, args) {
    const server = get(serverIdOrName);
    if (!server) throw new Error("MCP 服务不存在：" + serverIdOrName);
    if (!server.enabled) throw new Error("MCP 服务未启用：" + server.name);
    const res = await runStdio(server, "call", toolName, args || {});
    return res.text;
  }
  return { list, get, upsert, remove, importFromDsh, probe, callTool, configFile, dshPatchPath };
}
