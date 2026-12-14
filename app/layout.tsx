"use client";

import { GeistMono } from "geist/font/mono";
import { Roboto_Mono } from "next/font/google";
import { Toaster } from "sonner";
import { ClerkProvider, useAuth } from '@clerk/nextjs';
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { ConvexReactClient } from "convex/react";
import ColorStyles from "@/components/shared/color-styles/color-styles";
import Scrollbar from "@/components/ui/scrollbar";
import { BigIntProvider } from "@/components/providers/BigIntProvider";
import "styles/main.css";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

const robotoMono = Roboto_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-roboto-mono",
});

// Metadata must be in a separate server component
// For now, set via document head

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <ClerkProvider>
      <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
        <html lang="zh-CN">
          <head>
            <title>织流（ZhiLiu）· 通用 Agent 流水线工作台</title>
            <meta
              name="description"
              content="织流（ZhiLiu）：基于 open-agent-builder 改造的通用 Agent 流水线工作台，支持可视化编排、人工审批、运行追踪与版本治理"
            />
            <link rel="icon" href="/favicon.png" />
            <ColorStyles />
          </head>
          <body
            className={`${GeistMono.variable} ${robotoMono.variable} font-sans text-accent-black bg-background-base overflow-x-clip`}
          >
            <BigIntProvider>
              <main className="overflow-x-clip">{children}</main>
              <Scrollbar />
              <Toaster position="bottom-right" />
            </BigIntProvider>
          </body>
        </html>
      </ConvexProviderWithClerk>
    </ClerkProvider>
  );
}
