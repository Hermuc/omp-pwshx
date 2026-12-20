/**
 * omp-pwshx —— omp 版单一 PowerShell 执行入口 + PowerShell 7 运行时保障。
 *
 * 模块边界（按职责分层，index 只做编排）：
 *  - core/      纯函数：修复 / 检查 / 编码 / here-string / 规则（无宿主依赖，可单测）
 *  - omp/       omp 适配：pi.exec 执行、模型文本渲染
 *  - tool/      工具层：pwsh_safe 的 schema / pipeline
 *  - runtime/   PowerShell 7 探测
 *
 * 执行流水线：明文 → fix → check → gate → base64 → pi.exec(pwsh -Command)
 */

import { getPluginSettings } from "@oh-my-pi/pi-coding-agent/extensibility/plugins/loader";
import { normalizeConfig, type PluginConfig } from "./lib/config.ts";
import { promptText } from "./lib/core/prompt.ts";
import { detectRuntime, type RuntimeInfo } from "./lib/runtime/detect.ts";
import { renderResult } from "./lib/omp/render.ts";
import { buildParameters, toolDescription, REFUSED_BASE, type ZodLike } from "./lib/tool/schema.ts";
import { executePipeline } from "./lib/tool/pipeline.ts";
import type { PiRunner } from "./lib/omp/exec.ts";

/** omp 扩展宿主的最小形状：只声明本插件实际用到的成员。 */
interface ExtensionHost extends PiRunner {
  zod: ZodLike;
  logger?: { warn?: (msg: string) => void; error?: (msg: string) => void };
  on(event: string, handler: (event: Record<string, unknown>, ctx: Record<string, unknown>) => unknown): void;
  registerTool(tool: Record<string, unknown>): void;
}

/** 插件包里声明的名字；omp 插件设置按这个 key 存放。 */
const PLUGIN_NAME = "omp-pwshx";

/** 运行时探测缓存 TTL（毫秒）：避免每次调用都 spawn 一次 pwsh 探版本。 */
const RUNTIME_TTL_MS = 60_000;

/** 把 systemPrompt（字符串或分段数组）归一化为字符串。 */
function joinPrompt(raw: unknown): string {
  return Array.isArray(raw)
    ? raw.filter((s): s is string => typeof s === "string").join("\n\n")
    : typeof raw === "string"
      ? raw
      : "";
}

/** 运行时不可用时的统一拒绝结果。 */
function refusalResult(reason: string) {
  return {
    content: [{ type: "text", text: reason }],
    details: { ...REFUSED_BASE, refusalReason: reason },
  };
}

export default function ompPwshx(pi: ExtensionHost): void {
  /** 读取当前会话 cwd 对应的插件设置；失败时退回环境变量/默认值，不让工具消失。 */
  async function loadConfig(cwd: unknown): Promise<PluginConfig> {
    const dir = typeof cwd === "string" && cwd.length > 0 ? cwd : process.cwd();
    try {
      return normalizeConfig(await getPluginSettings(PLUGIN_NAME, dir));
    } catch (error) {
      pi.logger?.warn?.(`omp-pwshx: failed to load plugin settings: ${String(error)}`);
      return normalizeConfig();
    }
  }

  let cachedRuntime: { at: number; overridePath: string; value: RuntimeInfo | undefined } | undefined;

  async function getRuntime(overridePath: string): Promise<RuntimeInfo | undefined> {
    const now = Date.now();
    if (
      cachedRuntime !== undefined &&
      cachedRuntime.overridePath === overridePath &&
      now - cachedRuntime.at < RUNTIME_TTL_MS
    ) {
      return cachedRuntime.value;
    }
    const value = await detectRuntime(pi, { overridePath });
    cachedRuntime = { at: now, overridePath, value };
    return value;
  }

  function registerSafely(label: string, fn: () => void, level: "warn" | "error" = "warn"): void {
    try {
      fn();
    } catch (error) {
      pi.logger?.[level]?.(`omp-pwshx: ${label} failed: ${String(error)}`);
    }
  }

  // 1) prompt 段：只描述 pwsh_safe 的增量能力
  registerSafely("prompt section", () => {
    pi.on("before_agent_start", async (event) => {
      const original = joinPrompt(event?.systemPrompt);
      const block = "## PowerShell execution\n" + promptText();
      return { systemPrompt: original ? original + "\n\n" + block : block };
    });
  });

  // 2) pwsh_safe 工具
  registerSafely(
    "pwsh_safe registration",
    () => {
      pi.registerTool({
        name: "pwsh_safe",
        label: "PowerShell (safe)",
        description: toolDescription(),
        parameters: buildParameters(pi.zod),
        loadMode: "essential",
        async execute(
          _toolCallId: string,
          params: Record<string, unknown>,
          signal: AbortSignal | undefined,
          _onUpdate: unknown,
          ctx: Record<string, unknown>,
        ) {
          const config = await loadConfig(ctx?.cwd);
          const runtime = await getRuntime(config.overridePath);
          if (runtime === undefined) {
            return refusalResult(
              "pwsh_safe: PowerShell 7 (pwsh.exe) was not found. Install PowerShell 7 or set the overridePath setting " +
                "(omp plugin config set omp-pwshx overridePath <pwsh.exe>) or OMP_PWSHX_PATH.",
            );
          }
          if (config.requirePwsh7 && !runtime.usable) {
            return refusalResult(
              `pwsh_safe: ${runtime.path} reports PowerShell ${runtime.version ?? "unknown"} ` +
                `(major ${runtime.major ?? "?"}); PowerShell 7+ is required. ` +
                "Install PowerShell 7 or fix the overridePath setting.",
            );
          }
          const value = await executePipeline(pi, params, ctx, config, {
            pwshPath: runtime.path,
            cwd: typeof ctx?.cwd === "string" ? ctx.cwd : undefined,
            signal,
          });
          return { content: renderResult(value), details: value };
        },
      });
    },
    "error",
  );

  // 3) pwsh7_status 诊断工具
  registerSafely("pwsh7_status registration", () => {
    pi.registerTool({
      name: "pwsh7_status",
      label: "PowerShell 7 status",
      description: "Report the PowerShell 7 runtime that pwsh_safe uses: path, version, source and usability.",
      parameters: pi.zod.object({}),
      loadMode: "essential",
      async execute(
        _toolCallId: string,
        _params: Record<string, unknown>,
        _signal?: AbortSignal,
        _onUpdate?: unknown,
        ctx?: Record<string, unknown>,
      ) {
        const config = await loadConfig(ctx?.cwd);
        const runtime = await getRuntime(config.overridePath);
        const lines = [
          `platform: ${process.platform}`,
          "required: PowerShell 7+",
          runtime === undefined
            ? "pwsh: not found"
            : [
                `pwsh path: ${runtime.path}`,
                `source: ${runtime.source}`,
                `version: ${runtime.version ?? "unknown"}`,
                `usable: ${runtime.usable ? "yes" : "no"}`,
              ].join("\n"),
        ];
        return {
          content: [{ type: "text", text: lines.join("\n") }],
          details: { runtime: runtime ?? null, config },
        };
      },
    });
  });
}
