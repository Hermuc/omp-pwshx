/**
 * 插件配置：默认值集中在此。
 * 优先级：omp 插件设置（omp plugin config） > 环境变量 > 默认值；非法值逐级回落，绝不抛错。
 */

export interface PluginConfig {
  fixLevel: "safe" | "full" | "off";
  checkMode: "block" | "warn" | "off";
  timeoutMs: number;
  maxEncodedChars: number;
  overridePath: string;
  requirePwsh7: boolean;
}

export const DEFAULT_CONFIG: Readonly<PluginConfig> = Object.freeze({
  fixLevel: "safe",
  checkMode: "block",
  timeoutMs: 120000,
  maxEncodedChars: 24000,
  overridePath: "",
  requirePwsh7: true,
});

const FIX_LEVELS: Record<string, true> = { safe: true, full: true, off: true };
const CHECK_MODES: Record<string, true> = { block: true, warn: true, off: true };

type RawConfig = Partial<Record<keyof PluginConfig, unknown>>;

function envString(name: string): string | undefined {
  const v = process.env[name];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

function envInt(name: string): number | undefined {
  const raw = envString(name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

function envBool(name: string): boolean | undefined {
  const raw = envString(name);
  if (raw === undefined) return undefined;
  const low = raw.toLowerCase();
  if (low === "1" || low === "true" || low === "yes" || low === "on") return true;
  if (low === "0" || low === "false" || low === "no" || low === "off") return false;
  return undefined;
}

function pickEnum<T extends string>(raw: unknown, allowed: Record<string, true>): T | undefined {
  return typeof raw === "string" && allowed[raw] === true ? (raw as T) : undefined;
}

/**
 * 归一化配置：插件设置 > 环境变量 > 默认值。非法值回落下一级。
 * @param {RawConfig|undefined} [raw] omp getPluginSettings 返回的设置对象
 * @returns {PluginConfig}
 */
export function normalizeConfig(raw?: RawConfig): PluginConfig {
  const r = raw ?? {};
  const fixLevel =
    pickEnum<PluginConfig["fixLevel"]>(r.fixLevel, FIX_LEVELS) ??
    pickEnum<PluginConfig["fixLevel"]>(envString("OMP_PWSHX_FIX_LEVEL"), FIX_LEVELS) ??
    DEFAULT_CONFIG.fixLevel;
  const checkMode =
    pickEnum<PluginConfig["checkMode"]>(r.checkMode, CHECK_MODES) ??
    pickEnum<PluginConfig["checkMode"]>(envString("OMP_PWSHX_CHECK_MODE"), CHECK_MODES) ??
    DEFAULT_CONFIG.checkMode;
  return {
    fixLevel,
    checkMode,
    timeoutMs:
      (typeof r.timeoutMs === "number" && Number.isFinite(r.timeoutMs) && r.timeoutMs > 0
        ? Math.floor(r.timeoutMs)
        : undefined) ??
      envInt("OMP_PWSHX_TIMEOUT_MS") ??
      DEFAULT_CONFIG.timeoutMs,
    maxEncodedChars:
      (typeof r.maxEncodedChars === "number" && Number.isFinite(r.maxEncodedChars) && r.maxEncodedChars > 0
        ? Math.floor(r.maxEncodedChars)
        : undefined) ??
      envInt("OMP_PWSHX_MAX_ENCODED_CHARS") ??
      DEFAULT_CONFIG.maxEncodedChars,
    overridePath:
      (typeof r.overridePath === "string" && r.overridePath.trim().length > 0 ? r.overridePath.trim() : undefined) ??
      envString("OMP_PWSHX_PATH") ??
      DEFAULT_CONFIG.overridePath,
    requirePwsh7:
      (typeof r.requirePwsh7 === "boolean" ? r.requirePwsh7 : undefined) ??
      envBool("OMP_PWSHX_REQUIRE_PWSH7") ??
      DEFAULT_CONFIG.requirePwsh7,
  };
}
