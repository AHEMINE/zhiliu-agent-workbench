/*
 * @Description: 织流（ZhiLiu）通用 Agent 流水线工作台路由：在 open-agent-builder 仓库内承载交付级工作台原型
 * @Author: hehao
 * @Date: 2026-12-14 23:58:00
 * @LastEditors: hehao
 * @LastEditTime: 2026-12-14 23:58:00
 */
"use client";

export default function ZhiliuWorkbenchPage() {
  return (
    <main
      style={{
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
        background: "#F5F2EC",
      }}
    >
      <iframe
        title="织流 · 通用 Agent 流水线工作台"
        src="/zhiliu/index.html"
        style={{ width: "100%", height: "100%", border: 0 }}
      />
    </main>
  );
}
