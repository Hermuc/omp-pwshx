# omp-pwshx

omp 版 `dsh-pwshx`：给 omp 提供单一 PowerShell 执行入口 `pwsh_safe`，内置
auto-fix、坑位检查、danger-gate、UTF-8 base64 ScriptBlock 传输与 PowerShell 7 探测。

## 结构

```text
index.ts                 扩展入口：注册工具 + prompt 段
lib/
├── config.ts            配置默认值与环境变量覆盖
├── core/                纯函数：fix / check / encode / here-string / 规则（无宿主依赖）
├── omp/                 omp 适配：exec.ts（pi.exec 封装）、render.ts（模型文本）
├── tool/                工具层：schema.ts / pipeline.ts
└── runtime/detect.ts    PowerShell 7 探测
```

## 执行流水线

```text
明文脚本 → auto-fix → pscheck → danger-gate → UTF-8 base64 ScriptBlock → pwsh -Command → 结果
```

## 工具

| 工具 | 作用 |
|---|---|
| `pwsh_safe` | 唯一 PowerShell 执行入口：auto-fix + pscheck + danger-gate + base64 + 超时 |
| `pwsh7_status` | 报告当前使用的 pwsh 路径、版本、来源与可用性 |

## 配置

优先用 omp 插件设置（写入 `~/.omp/plugins/omp-plugins.lock.json` 的 `settings.omp-pwshx`）：

```sh
omp plugin config list omp-pwshx
omp plugin config set omp-pwshx fixLevel off
omp plugin config set omp-pwshx checkMode warn
omp plugin config set omp-pwshx overridePath "C:/Program Files/PowerShell/7/pwsh.exe"
omp plugin config delete omp-pwshx overridePath
```

| 设置项 | 默认 | 说明 |
|---|---|---|
| `fixLevel` | `safe` | 自动修复强度：`safe`（仅安全修复）/ `full`（全量修复）/ `off`（关闭自动修复） |
| `checkMode` | `block` | 坑位检查：`block`（命中阻断级规则时拒绝执行）/ `warn`（仅告警）/ `off`（关闭检查） |
| `overridePath` | 空 | 手动指定 `pwsh.exe` 路径；留空自动探测 PowerShell 7 |

修改后新开的 omp 会话生效（扩展代码只在启动时加载）。

### 环境变量兜底

插件设置未设置时，使用对应环境变量作兜底：

| 变量 | 对应设置项 | 默认 | 说明 |
|---|---|---|---|
| `OMP_PWSHX_FIX_LEVEL` | `fixLevel` | `safe` | `safe` / `full` / `off` |
| `OMP_PWSHX_CHECK_MODE` | `checkMode` | `block` | `block` / `warn` / `off` |
| `OMP_PWSHX_PATH` | `overridePath` | 自动探测 | 指定 `pwsh.exe` 路径 |

以下内部边界不暴露为插件设置，仍可用环境变量微调：

| 变量 | 默认 | 说明 |
|---|---|---|
| `OMP_PWSHX_TIMEOUT_MS` | `120000` | 单次执行默认超时（毫秒）；单次调用可用 `timeoutMs` 参数覆盖 |
| `OMP_PWSHX_MAX_ENCODED_CHARS` | `24000` | 编码后命令串长度上限 |
| `OMP_PWSHX_REQUIRE_PWSH7` | `true` | 强制要求 PowerShell 7+ |

## 安装

```powershell
omp plugin link D:/Repos/omp-pwshx
# 或直接放到 ~/.omp/agent/extensions/omp-pwshx/
```

## 与 dsh-pwshx 的差异

- 用 omp 的 `pi.exec` 取代 `ctx.shell`，用 `pi.registerTool` 取代 `ctx.tools.register`。
- 去掉 DSH 专属的沙箱升级、后台 job promote、`pwsh7_install`（Store 安装）、客户端 UI 与 `cordis.patch.yml`。
- `pwsh7_status` 保留；`pwsh7_install` 省略（omp 无审批/沙箱服务，交给用户手动安装）。

## License

MIT，见 LICENSE 与 NOTICE。
