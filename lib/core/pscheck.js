/**
 * pscheck.js —— 规则引擎的公开入口：run / check / formatHits。
 * 移植自 dsh-pwshx（MIT），上游 @chaggle/dsh-powershell-check（MIT）。
 */

import { RULES } from "./pscheck-rules.js";
export { RULES };

/** Run every rule against one command and return the matching rule objects. */
export function run(cmd) {
  return RULES.filter((r) => r.test(cmd));
}

/** Gate view: split matches into blocking and advisory buckets. */
export function check(cmd) {
  const all = run(cmd);
  return {
    blocking: all.filter((r) => r.severity === "blocking"),
    advisory: all.filter((r) => r.severity === "advisory"),
    all,
  };
}

/** Render matched rules in the requested language, for deny reasons and CLI output. */
export function formatHits(hits, lang = "zh") {
  return hits
    .map(
      (r) =>
        "  [" +
        r.id +
        "] " +
        (lang === "en" ? r.titleEn : r.title) +
        "（" +
        r.blog +
        "）" +
        NL +
        "      " +
        (lang === "en" ? r.fixEn : r.fix),
    )
    .join("" + NL);
}

export const NL = String.fromCharCode(10);
