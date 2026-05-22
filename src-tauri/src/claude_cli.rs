//! Shared helper for spawning the user's locally-installed `claude` CLI
//! (Claude Code) in headless mode.
//!
//! Both `scan::claude_code` (receipt / income-doc extraction) and
//! `ai::claude_code` (period insights) need the same plumbing: resolve
//! the binary path, run `claude -p "<prompt>" --output-format json`,
//! parse the response envelope, and strip incidental markdown fencing
//! from the inner JSON. This module centralises that.
//!
//! Failure surfaces are mapped to a small error enum that both callers
//! convert into their own taxonomy (`ScanError` / `AiError`).

use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use serde::Deserialize;
use serde_json::Value;
use thiserror::Error;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::time::timeout;

/// Auto-discovery candidates, in order. The first one that exists wins.
/// Keep this list short and predictable — users with a non-standard
/// install path can paste it in Settings.
const DISCOVERY_CANDIDATES: &[&str] = &[
    // Anthropic's official local installer (claude-code/local-install).
    "~/.claude/local/claude",
    // npm-global (`npm i -g @anthropic-ai/claude-code`).
    "~/.npm-global/bin/claude",
    "~/.local/bin/claude",
    // Homebrew on Apple Silicon and Intel respectively.
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
];

#[derive(Debug, Error)]
pub enum ClaudeCliError {
    /// Binary not found at the override path / via auto-discovery.
    #[error("not configured: {0}")]
    NotConfigured(String),

    /// Subprocess exited non-zero or otherwise failed to communicate.
    #[error("internal: {0}")]
    Internal(String),

    /// Subprocess succeeded but the response couldn't be parsed.
    #[error("parse: {0}")]
    Parse(String),
}

/// Options for a single `claude -p` invocation.
pub struct RunOptions {
    /// Wall-clock cap. The model can stall on large inputs; surfacing a
    /// timeout is friendlier than a hung "extracting…" spinner.
    pub timeout: Duration,
    /// Permission mode passed to `--permission-mode`. The common values
    /// are `"default"` (prompt on each tool use), `"bypassPermissions"`
    /// (no prompts, safe inside our process where we built the prompt
    /// ourselves), and `"acceptEdits"`.
    pub permission_mode: &'static str,
    /// `--allowedTools` value, or `None` to omit the flag entirely.
    /// Scan uses `"Read"` so Claude can view image files; AI passes
    /// `None` because the insight call doesn't need any tools.
    pub allowed_tools: Option<&'static str>,
}

impl RunOptions {
    pub fn scan_defaults() -> Self {
        Self {
            timeout: Duration::from_secs(60),
            permission_mode: "bypassPermissions",
            allowed_tools: Some("Read"),
        }
    }

    pub fn insight_defaults() -> Self {
        Self {
            timeout: Duration::from_secs(60),
            permission_mode: "bypassPermissions",
            // No tools needed — the insight call is pure text-in / JSON-out.
            allowed_tools: None,
        }
    }
}

/// Resolve the `claude` binary path. If `override_path` is set and
/// exists, that wins. Otherwise scan a small set of common install
/// paths, then fall back to `which claude`. Returns `NotConfigured`
/// when nothing matches.
pub async fn resolve_binary(override_path: Option<&PathBuf>) -> Result<PathBuf, ClaudeCliError> {
    if let Some(p) = override_path {
        if tokio::fs::metadata(p).await.is_ok() {
            return Ok(p.clone());
        }
        return Err(ClaudeCliError::NotConfigured(format!(
            "Configured Claude binary path does not exist: {}",
            p.display()
        )));
    }

    for candidate in DISCOVERY_CANDIDATES {
        let expanded = expand_tilde(candidate);
        if tokio::fs::metadata(&expanded).await.is_ok() {
            return Ok(expanded);
        }
    }

    if let Some(p) = which_claude().await {
        return Ok(p);
    }

    Err(ClaudeCliError::NotConfigured(
        "Claude Code binary not found. Install with `npm i -g @anthropic-ai/claude-code` \
         or set the path in Settings."
            .into(),
    ))
}

/// Run `claude -p "<prompt>" --output-format json …`, parse the
/// envelope (`{ "result": "<text>" }`), strip optional markdown fences
/// from `result`, extract the first balanced JSON object if there's
/// surrounding prose, and return it as a `serde_json::Value`. Callers
/// then map that Value into their own typed shape.
pub async fn run_claude(
    binary: &PathBuf,
    prompt: &str,
    options: RunOptions,
) -> Result<Value, ClaudeCliError> {
    let permission_mode = options.permission_mode;
    let allowed_tools = options.allowed_tools;
    let wall_clock = options.timeout;
    let binary = binary.clone();
    let prompt = prompt.to_string();

    let run = async move {
        let mut cmd = Command::new(&binary);
        cmd.arg("-p")
            .arg(&prompt)
            .arg("--output-format")
            .arg("json")
            .arg("--permission-mode")
            .arg(permission_mode)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(tools) = allowed_tools {
            cmd.arg("--allowedTools").arg(tools);
        }

        let output = cmd
            .output()
            .await
            .map_err(|e| ClaudeCliError::Internal(format!("spawn claude: {e}")))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(ClaudeCliError::Internal(format!(
                "claude exited with status {}: {}",
                output.status,
                if stderr.is_empty() {
                    "(no stderr)"
                } else {
                    &stderr
                }
            )));
        }
        let stdout = String::from_utf8(output.stdout)
            .map_err(|e| ClaudeCliError::Parse(format!("claude stdout not utf-8: {e}")))?;
        parse_envelope(&stdout)
    };

    match timeout(wall_clock, run).await {
        Ok(res) => res,
        Err(_) => Err(ClaudeCliError::Internal(format!(
            "claude extraction timed out after {}s",
            wall_clock.as_secs()
        ))),
    }
}

/// `claude --output-format json` returns a structured envelope. We only
/// care about the `result` text; everything else (session id, duration,
/// model name) is irrelevant for the code paths in this module.
#[derive(Debug, Deserialize)]
struct ClaudeEnvelope {
    #[serde(default)]
    subtype: Option<String>,
    #[serde(default)]
    result: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default, rename = "is_error")]
    is_error: Option<bool>,
}

pub fn parse_envelope(stdout: &str) -> Result<Value, ClaudeCliError> {
    let env: ClaudeEnvelope = serde_json::from_str(stdout.trim())
        .map_err(|e| ClaudeCliError::Parse(format!("claude envelope: {e}; raw: {stdout}")))?;

    if env.is_error.unwrap_or(false) {
        let detail = env
            .error
            .or(env.subtype)
            .unwrap_or_else(|| "claude returned an error".into());
        return Err(ClaudeCliError::Internal(format!("claude: {detail}")));
    }

    let result = env
        .result
        .ok_or_else(|| ClaudeCliError::Parse("claude envelope missing `result` field".into()))?;

    let cleaned = strip_code_fences(&result);
    let json_text = extract_first_json_object(&cleaned).unwrap_or(cleaned);

    serde_json::from_str::<Value>(&json_text)
        .map_err(|e| ClaudeCliError::Parse(format!("inner JSON: {e}; raw: {json_text}")))
}

/// Strip optional ```json … ``` (or ``` … ```) fences. Defensive — the
/// prompt asks for raw JSON but models sometimes wrap anyway.
pub fn strip_code_fences(s: &str) -> String {
    let trimmed = s.trim();
    if !trimmed.starts_with("```") {
        return trimmed.to_string();
    }
    let after_open = trimmed.trim_start_matches("```");
    // Optional language tag on the same line as the opening fence.
    let after_lang = match after_open.find('\n') {
        Some(idx) => &after_open[idx + 1..],
        None => after_open,
    };
    let body = after_lang.trim_end_matches("```").trim_end();
    body.trim().to_string()
}

/// If the cleaned result still has surrounding prose, isolate the first
/// `{...}` block by balanced-brace scan. Returns None if no balanced
/// object is found; the caller then tries to parse `s` as-is.
pub fn extract_first_json_object(s: &str) -> Option<String> {
    let start = s.find('{')?;
    let bytes = s.as_bytes();
    let mut depth = 0i32;
    let mut in_string = false;
    let mut escape = false;
    for i in start..bytes.len() {
        let c = bytes[i] as char;
        if escape {
            escape = false;
            continue;
        }
        if c == '\\' && in_string {
            escape = true;
            continue;
        }
        if c == '"' {
            in_string = !in_string;
            continue;
        }
        if in_string {
            continue;
        }
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(s[start..=i].to_string());
                }
            }
            _ => {}
        }
    }
    None
}

fn expand_tilde(p: &str) -> PathBuf {
    if let Some(rest) = p.strip_prefix("~/") {
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(p)
}

/// `which claude` via a single subprocess. Returns None if the shell
/// can't find it (typical for GUI-launched apps on macOS where PATH
/// is minimal).
async fn which_claude() -> Option<PathBuf> {
    let mut cmd = Command::new("/usr/bin/env");
    cmd.arg("which")
        .arg("claude")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd.spawn().ok()?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.shutdown().await;
    }
    let output = child.wait_with_output().await.ok()?;
    if !output.status.success() {
        return None;
    }
    let line = String::from_utf8(output.stdout).ok()?;
    let trimmed = line.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_code_fences_handles_bare_json() {
        let s = "{\"a\":1}";
        assert_eq!(strip_code_fences(s), "{\"a\":1}");
    }

    #[test]
    fn strip_code_fences_strips_json_lang_tag() {
        let s = "```json\n{\"a\":1}\n```";
        assert_eq!(strip_code_fences(s), "{\"a\":1}");
    }

    #[test]
    fn strip_code_fences_strips_bare_fence() {
        let s = "```\n{\"a\":1}\n```";
        assert_eq!(strip_code_fences(s), "{\"a\":1}");
    }

    #[test]
    fn extract_first_json_object_skips_prose() {
        let s = "Sure! Here's the data: {\"a\":1,\"b\":\"}\"}. Hope this helps.";
        assert_eq!(
            extract_first_json_object(s).as_deref(),
            Some(r#"{"a":1,"b":"}"}"#),
        );
    }

    #[test]
    fn extract_first_json_object_returns_none_for_no_braces() {
        assert_eq!(extract_first_json_object("nothing here"), None);
    }

    #[test]
    fn parse_envelope_extracts_inner_json() {
        let env = r#"{"subtype":"success","result":"{\"x\":1}"}"#;
        let v = parse_envelope(env).unwrap();
        assert_eq!(v["x"], 1);
    }

    #[test]
    fn parse_envelope_handles_fenced_result() {
        let env = r#"{"result":"```json\n{\"merchant\":\"Bee\"}\n```"}"#;
        let v = parse_envelope(env).unwrap();
        assert_eq!(v["merchant"], "Bee");
    }

    #[test]
    fn parse_envelope_propagates_is_error() {
        let env = r#"{"is_error":true,"error":"rate limited"}"#;
        let err = parse_envelope(env).unwrap_err();
        match err {
            ClaudeCliError::Internal(msg) => assert!(msg.contains("rate limited")),
            other => panic!("expected Internal, got {other:?}"),
        }
    }

    #[test]
    fn expand_tilde_resolves_against_home() {
        std::env::set_var("HOME", "/tmp/fakehome");
        let p = expand_tilde("~/.claude/local/claude");
        assert_eq!(p, PathBuf::from("/tmp/fakehome/.claude/local/claude"));
    }
}
