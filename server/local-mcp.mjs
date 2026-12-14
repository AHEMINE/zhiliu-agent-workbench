/*
 * @Description: 织流内置本地 MCP 服务（stdio JSON-RPC）：把真实项目目录的检索/读取能力作为 MCP 工具暴露给工作台
 * @Author: hehao
 * @Date: 2026-12-15 00:28:00
 * @LastEditors: hehao
 * @LastEditTime: 2026-12-15 00:28:00
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const projectRoot = path.resolve(process.env.ZHILIU_PROJECT_ROOT || process.argv[2] || process.cwd());
const SKIP_DIRS = new Set(["node_modules", ".git", "target", "dist", "build", ".dshwolf", ".work", ".dsh-code-index", "cesiumMap"]);
const TEXT_EXTS = new Set([".md", ".java", ".xml", ".yml", ".yaml", ".json", ".js", ".ts", ".tsx", ".vue", ".css", ".html", ".sql", ".properties"]);

function insideRoot(p) {
  const full = path.resolve(projectRoot, p);
  if (full !== projectRoot && !full.startsWith(projectRoot + path.sep)) throw new Error("路径必须位于项目根目录内");
  return full;
}
function walk(dir, out, limit) {
  if (out.length >= limit) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (out.length >= limit) return;
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(full, out, limit); }
    else if (TEXT_EXTS.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
}
const tools = [
  {
    name: "project_search",
    description: "在当前项目目录中按关键字检索文本文件，返回 相对路径:行号: 内容",
    inputSchema: { type: "object", properties: { query: { type: "string" }, path: { type: "string" }, max_results: { type: "number" } }, required: ["query"] }
  },
  {
    name: "project_read_file",
    description: "读取项目内某个文件的真实内容片段",
    inputSchema: { type: "object", properties: { path: { type: "string" }, max_chars: { type: "number" } }, required: ["path"] }
  },
  {
    name: "project_list",
    description: "列出项目目录下的文件",
    inputSchema: { type: "object", properties: { path: { type: "string" }, limit: { type: "number" } } }
  }
];
function callTool(name, args) {
  if (name === "project_search") {
    const query = String(args.query || "").toLowerCase();
    if (!query) return "缺少 query 参数";
    const base = insideRoot(args.path || ".");
    const files = [];
    if (fs.existsSync(base) && fs.statSync(base).isFile()) files.push(base); else walk(base, files, 4000);
    const maxResults = Math.min(Number(args.max_results || 12), 40);
    const hits = [];
    for (const file of files) {
      if (hits.length >= maxResults) break;
      let text;
      try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
      if (text.includes("\u0000")) continue;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length && hits.length < maxResults; i++) {
        if (lines[i].toLowerCase().includes(query)) hits.push(path.relative(projectRoot, file).replace(/\\/g, "/") + ":" + (i + 1) + ": " + lines[i].trim().slice(0, 220));
      }
    }
    return hits.length ? hits.join("\n") : "未找到包含「" + args.query + "」的内容";
  }
  if (name === "project_read_file") {
    const full = insideRoot(args.path || "");
    const maxChars = Math.min(Number(args.max_chars || 2000), 12000);
    const text = fs.readFileSync(full, "utf8");
    return text.slice(0, maxChars) + (text.length > maxChars ? "\n…（已截断，共 " + text.length + " 字符）" : "");
  }
  if (name === "project_list") {
    const base = insideRoot(args.path || ".");
    const limit = Math.min(Number(args.limit || 80), 300);
    const out = [];
    if (fs.existsSync(base) && fs.statSync(base).isDirectory()) {
      const stack = [base];
      while (stack.length && out.length < limit) {
        const dir = stack.pop();
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of entries) {
          if (e.name.startsWith(".")) continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) stack.push(full); }
          else if (out.length < limit) out.push(path.relative(projectRoot, full).replace(/\\/g, "/"));
        }
      }
    }
    return out.join("\n") || "目录为空";
  }
  throw new Error("未知工具：" + name);
}
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\n"); }
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id == null) return;
  try {
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "zhiliu-local-mcp", version: "0.1.0" }, instructions: "项目根目录：" + projectRoot } });
      return;
    }
    if (msg.method === "tools/list") { send({ jsonrpc: "2.0", id: msg.id, result: { tools } }); return; }
    if (msg.method === "tools/call") {
      const text = callTool(msg.params.name, msg.params.arguments || {});
      send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }], isError: false } });
      return;
    }
    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
  } catch (err) {
    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: err.message || String(err) } });
  }
});
