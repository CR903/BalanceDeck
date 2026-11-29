/* global process */
/**
 * Trellis Workflow State Injection Plugin
 *
 * Per-turn UserPromptSubmit equivalent for OpenCode V2.
 *
 * On every model request, inject a short <workflow-state> breadcrumb
 * into the per-dispatch working copy of the prompt via
 * `ctx.session.hook("context", ...)`. Stored history and the TUI
 * are not modified (issue #553). Breadcrumb text is pulled exclusively
 * from the project's workflow.md [workflow-state:STATUS] tag blocks —
 * workflow.md is the single source of truth. There are no fallback
 * tables in this plugin: when workflow.md is missing or a tag is
 * absent, the breadcrumb degrades to a generic
 * "Refer to workflow.md for current step." line so users see (and fix)
 * the broken state instead of the plugin silently masking it.
 *
 * Silently skips when:
 *   - No .trellis/ directory
 *   - No active task in the session runtime context
 *   - task.json malformed or missing status
 */

import { existsSync, readFileSync } from "fs"
import { join } from "path"
import {
  V2_CONTEXT_HOOK,
  lastUserTextV2,
  messageAlreadyHasMarkerV2,
  prependTextToUserMessageV2,
} from "../lib/context-visibility-v2.js"
import { TrellisContext, debugLog, isTrellisSubagent } from "../lib/trellis-context.js"

// Supports STATUS values with letters, digits, underscores, hyphens
// (so "in-review" / "blocked-by-team" work alongside "in_progress").
const TAG_RE = /\[workflow-state:([A-Za-z0-9_-]+)\]\s*\n([\s\S]*?)\n\s*\[\/workflow-state:\1\]/g

// Escape hatch for the per-turn breadcrumb (issue #427). Mirrors
// `common.config.get_prompt_injection_config()` / the shared Python hook's
// `_resolve_skip_keyword()` + `prompt_has_skip_keyword()`.
const DEFAULT_PROMPT_INJECTION_SKIP_KEYWORD = "no-trellis"

// Per-dispatch dedup marker. `buildBreadcrumb` always wraps its body in
// this tag, so seeing it in the latest user message means this turn's
// breadcrumb is already in place. The V2 `context` hook fires once per
// model request — including every tool-driven continuation — over a reused
// messages array, so this guard is required, not merely an optimization.
const BREADCRUMB_MARKER = "<workflow-state>"

function stripInlineComment(value) {
  let inQuote = null
  for (let idx = 0; idx < value.length; idx++) {
    const ch = value[idx]
    if (inQuote) {
      if (ch === inQuote) inQuote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch
      continue
    }
    if (ch === "#" && (idx === 0 || /\s/.test(value[idx - 1]))) return value.slice(0, idx)
  }
  return value
}

function unquoteYaml(s) {
  if (s.length >= 2 && s[0] === s[s.length - 1] && (s[0] === '"' || s[0] === "'")) return s.slice(1, -1)
  return s
}

/**
 * Line-based parser for ONLY the `prompt_injection:` block of
 * `.trellis/config.yaml`. Not a general YAML parser — mirrors
 * `common.config.get_prompt_injection_config()` semantics for this section
 * only (missing key keeps the default; non-string value keeps the default).
 */
function readSkipKeyword(directory) {
  const path = join(directory, ".trellis", "config.yaml")
  if (!existsSync(path)) return DEFAULT_PROMPT_INJECTION_SKIP_KEYWORD
  let text
  try {
    text = readFileSync(path, "utf-8")
  } catch {
    return DEFAULT_PROMPT_INJECTION_SKIP_KEYWORD
  }

  let inSection = false
  let sectionIndent = -1
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!inSection) {
      if (/^prompt_injection\s*:\s*(#.*)?$/.test(trimmed)) {
        inSection = true
        sectionIndent = rawLine.length - rawLine.trimStart().length
      }
      continue
    }
    if (!trimmed || trimmed.startsWith("#")) continue
    const indent = rawLine.length - rawLine.trimStart().length
    if (indent <= sectionIndent) break
    const m = trimmed.match(/^skip_keyword\s*:\s*(.*)$/)
    if (!m) continue
    return unquoteYaml(stripInlineComment(m[1]).trim())
  }
  return DEFAULT_PROMPT_INJECTION_SKIP_KEYWORD
}

/**
 * Case-insensitive, word-boundary match of `keyword` in `text`. Hyphen
 * counts as a word char so "no-trellisx" / "xno-trellis" don't match, but
 * punctuation/whitespace boundaries do. Empty keyword never matches.
 */
function promptHasSkipKeyword(text, keyword) {
  if (!keyword || typeof text !== "string") return false
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const pattern = new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, "i")
  return pattern.test(text)
}

/**
 * Parse workflow.md for [workflow-state:STATUS] blocks.
 *
 * Returns {status: body}. workflow.md is the single source of truth —
 * there are no fallback tables here. Missing tags (or a missing /
 * unreadable workflow.md) fall back to a generic line in
 * buildBreadcrumb so users see the broken state and fix workflow.md
 * rather than the plugin silently masking it.
 */
function loadBreadcrumbs(directory) {
  const workflowPath = join(directory, ".trellis", "workflow.md")
  if (!existsSync(workflowPath)) return {}
  let content
  try {
    content = readFileSync(workflowPath, "utf-8")
  } catch {
    return {}
  }
  const result = {}
  for (const match of content.matchAll(TAG_RE)) {
    const status = match[1]
    const body = match[2].trim()
    if (body) result[status] = body
  }
  return result
}

/**
 * Get (taskId, status) from active task, or null if no active task.
 */
function getActiveTask(ctx, platformInput = null) {
  const active = ctx.getActiveTask(platformInput)
  const taskRef = active.taskPath
  if (!taskRef) return null
  const taskDir = ctx.resolveTaskDir(taskRef)
  if (active.stale || !taskDir || !existsSync(taskDir)) {
    return { id: taskRef.split("/").pop(), status: "stale", source: active.source }
  }
  const taskJsonPath = join(taskDir, "task.json")
  if (!existsSync(taskJsonPath)) return null
  try {
    const data = JSON.parse(readFileSync(taskJsonPath, "utf-8"))
    const status = typeof data.status === "string" ? data.status : ""
    if (!status) return null
    const id = data.id || taskRef.split("/").pop()
    return { id, status, source: active.source }
  } catch {
    return null
  }
}

/**
 * Build the <workflow-state>...</workflow-state> block.
 * - Known status (tag present in workflow.md) → detailed body
 * - Unknown status (no tag, or workflow.md missing) → generic
 *   "Refer to workflow.md for current step." line
 * - no_task pseudo-status (id === null) → header omits task info
 */
function buildBreadcrumb(id, status, templates) {
  let body = templates[status]
  if (body === undefined) {
    body = "Refer to workflow.md for current step."
  }
  const header = id === null ? `Status: ${status}` : `Task: ${id} (${status})`
  return `${BREADCRUMB_MARKER}\n${header}\n${body}\n</workflow-state>`
}

function hooksDisabled() {
  return process.env.TRELLIS_HOOKS === "0" || process.env.TRELLIS_DISABLE_HOOKS === "1"
}

// OpenCode V2 entrypoint: a default export carrying a stable `id` and
// `setup(ctx)`. The V1 `export default async ({ directory }) => ({ hooks })`
// shape is not recognized by V2, so a V1 entrypoint makes this plugin a
// silent no-op there.
export default {
  id: "trellis.workflow-state",

  async setup(ctx) {
    const directory = ctx.location.directory
    const trellis = new TrellisContext(directory)
    debugLog("workflow-state", "Plugin loaded, directory:", directory)

    // Resolved once per setup instead of per turn: config.yaml is a
    // per-project static file, and the skip keyword is read on every request.
    const skipKeyword = readSkipKeyword(directory)

    await ctx.session.hook(V2_CONTEXT_HOOK, async (event) => {
      try {
        // Skip Trellis sub-agent turns — the per-turn breadcrumb is for the
        // main session only; sub-agent context comes from the parent's
        // tool.execute.before injection.
        if (isTrellisSubagent(event)) {
          debugLog("workflow-state", "Skipping trellis subagent turn:", event?.agent)
          return
        }
        if (hooksDisabled()) return
        if (process.env.OPENCODE_NON_INTERACTIVE === "1") return
        if (!trellis.isTrellisProject()) return

        const messages = event?.messages
        if (!Array.isArray(messages)) return

        // Per-dispatch dedup: the V2 `context` hook can fire several times per
        // turn over a reused messages array, so re-injection must be skipped.
        if (messageAlreadyHasMarkerV2(messages, BREADCRUMB_MARKER)) {
          debugLog("workflow-state", "Skipping - breadcrumb already present this turn")
          return
        }

        // Escape hatch (issue #427): user prompt contains the skip keyword
        // as a standalone word — emit nothing for this turn only.
        if (promptHasSkipKeyword(lastUserTextV2(messages), skipKeyword)) {
          debugLog("workflow-state", "Skipping turn: skip keyword present in prompt")
          return
        }

        const templates = loadBreadcrumbs(directory)
        const task = getActiveTask(trellis, {
          sessionID: event.sessionID,
          agent: event.agent,
        })
        const breadcrumb = task
          ? buildBreadcrumb(task.id, task.status, templates)
          : buildBreadcrumb(null, "no_task", templates)

        prependTextToUserMessageV2(messages, breadcrumb)
        debugLog(
          "workflow-state",
          "Injected breadcrumb for task",
          task ? task.id : "none",
          "status",
          task ? task.status : "no_task",
        )
      } catch (error) {
        debugLog(
          "workflow-state",
          "Error in context hook:",
          error instanceof Error ? error.message : String(error),
        )
      }
    })
  },
}
