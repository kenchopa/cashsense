//! `ClaudeCodeInsightProvider` — generate period insights by spawning
//! the user's locally-installed `claude` CLI in headless mode.
//!
//! This mirrors `scan::claude_code` but for the insights pipeline. The
//! shared subprocess plumbing lives in `crate::claude_cli`; this file
//! owns the AI-specific prompt (tone rules + output schema) and the
//! retry-on-parse-failure semantics that the previous direct-API
//! provider had.
//!
//! Privacy: the `InsightRequest` type structurally forbids raw
//! transaction data (PRD §15). Switching from the direct Anthropic API
//! to the local Claude Code CLI does NOT change that contract — we
//! send the exact same JSON; the only difference is the transport.

use std::path::PathBuf;

use async_trait::async_trait;

use super::error::AiError;
use super::types::{InsightRequest, InsightResponse};
use super::InsightProvider;
use crate::claude_cli::{self, ClaudeCliError, RunOptions};

pub const SYSTEM_PROMPT: &str = concat!(
    "You are Cashsense's in-app financial assistant. ",
    "Tone rules (PRD §8.9): constructive, warm, encouraging; never moralise, ",
    "shame, or preach. Treat the user as a capable adult making good-faith ",
    "decisions. No hedging, no disclaimers, no boilerplate.\n\n",
    "You will receive a single JSON object describing one period of activity ",
    "(aggregated totals, category breakdown, optional previous-period totals, ",
    "optional recurring summary). The amounts are integer cents; the currency ",
    "is in the input.\n\n",
    "Return ONLY a valid JSON object matching this exact schema (PRD §21):\n",
    "{\n",
    "  \"headline\": string,        // 1 sentence, friendly\n",
    "  \"body\":     string,        // 2-4 sentences\n",
    "  \"tone\":     \"constructive\" | \"celebratory\" | \"cautionary\",\n",
    "  \"suggestions\": string[],   // 0-3 short, actionable items\n",
    "  \"flags\":     string[]      // tags like \"high_subscriptions\", \"no_savings\", \"above_avg_spend\"\n",
    "}\n\n",
    "HARD RULES:\n",
    " - Return ONLY the JSON object. No prose, no markdown fences, no commentary.\n",
    " - Do not invent amounts. Refer to figures qualitatively (\"about a third\", \"slightly more than last month\").\n",
    " - Do not request more data. Work with what you're given.\n",
    " - If the data is sparse (very few transactions), say so kindly.",
);

const RETRY_REMINDER: &str =
    "Your previous reply could not be parsed. Return ONLY the JSON object — no markdown fences, no commentary, no prose outside the JSON.";

pub struct ClaudeCodeInsightProvider {
    binary_path_override: Option<PathBuf>,
}

impl ClaudeCodeInsightProvider {
    pub fn new(binary_path_override: Option<PathBuf>) -> Self {
        Self {
            binary_path_override,
        }
    }
}

#[async_trait]
impl InsightProvider for ClaudeCodeInsightProvider {
    async fn generate(&self, request: InsightRequest) -> Result<InsightResponse, AiError> {
        let request_json = serde_json::to_string(&request)
            .map_err(|e| AiError::Internal(format!("serialise request: {e}")))?;

        let binary = claude_cli::resolve_binary(self.binary_path_override.as_ref())
            .await
            .map_err(map_cli_error)?;

        // First attempt. Build a prompt that embeds the system rules
        // and the request JSON inline. The CLI doesn't expose the
        // Messages-API-style `system` parameter, so we fold everything
        // into one prompt — the system rules are explicit enough on
        // their own that this works in practice.
        let first_prompt = build_prompt(&request_json, None);
        let first = claude_cli::run_claude(&binary, &first_prompt, RunOptions::insight_defaults())
            .await
            .map_err(map_cli_error)?;
        if let Ok(parsed) = serde_json::from_value::<InsightResponse>(first.clone()) {
            return Ok(parsed);
        }

        // Retry once with an explicit reminder, including the
        // offending JSON. Claude tends to self-correct on the second
        // pass; if it still doesn't, we surface a Parse error.
        let bad_reply = serde_json::to_string(&first).unwrap_or_else(|_| "<unprintable>".into());
        let retry_prompt = build_prompt(&request_json, Some(&bad_reply));
        let retried =
            claude_cli::run_claude(&binary, &retry_prompt, RunOptions::insight_defaults())
                .await
                .map_err(map_cli_error)?;
        serde_json::from_value::<InsightResponse>(retried).map_err(|e| {
            AiError::Parse(format!("not InsightResponse: {e}"))
        })
    }
}

fn map_cli_error(err: ClaudeCliError) -> AiError {
    match err {
        ClaudeCliError::NotConfigured(m) => AiError::NotConfigured(m),
        ClaudeCliError::Internal(m) => AiError::Internal(m),
        ClaudeCliError::Parse(m) => AiError::Parse(m),
    }
}

fn build_prompt(request_json: &str, prior_bad_reply: Option<&str>) -> String {
    match prior_bad_reply {
        None => format!(
            "{system}\n\n\
INPUT (JSON object describing the period):\n\
{request}\n\n\
Output the JSON object and nothing else.",
            system = SYSTEM_PROMPT,
            request = request_json,
        ),
        Some(bad) => format!(
            "{system}\n\n\
INPUT (JSON object describing the period):\n\
{request}\n\n\
Your previous reply was:\n\
{bad}\n\n\
{reminder}",
            system = SYSTEM_PROMPT,
            request = request_json,
            bad = bad,
            reminder = RETRY_REMINDER,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_prompt_first_attempt_carries_system_and_input() {
        let req = r#"{"periodType":"month"}"#;
        let prompt = build_prompt(req, None);
        assert!(prompt.contains("Tone rules"));
        assert!(prompt.contains("periodType"));
        // No retry reminder on the first attempt.
        assert!(!prompt.contains("could not be parsed"));
    }

    #[test]
    fn build_prompt_retry_includes_bad_reply_and_reminder() {
        let prompt = build_prompt("{}", Some("bogus"));
        assert!(prompt.contains("Your previous reply was:"));
        assert!(prompt.contains("bogus"));
        assert!(prompt.contains("could not be parsed"));
    }

    #[test]
    fn maps_cli_not_configured_to_ai_not_configured() {
        let mapped = map_cli_error(ClaudeCliError::NotConfigured("nope".into()));
        match mapped {
            AiError::NotConfigured(m) => assert_eq!(m, "nope"),
            other => panic!("expected NotConfigured, got {other:?}"),
        }
    }
}
