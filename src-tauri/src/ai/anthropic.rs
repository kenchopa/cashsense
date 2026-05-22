//! Anthropic Messages API `InsightProvider`.
//!
//! Direct HTTP call to `https://api.anthropic.com/v1/messages` using
//! the user-supplied API key. Coexists with [`super::claude_code`]
//! (which spawns the local CLI) — both ultimately route to Claude
//! models, but this one bills against the user's Anthropic API key
//! while the CLI uses their Claude Code subscription.
//!
//! API contract (Messages API, `anthropic-version: 2023-06-01`):
//!
//!   POST https://api.anthropic.com/v1/messages
//!   x-api-key: <key>
//!   anthropic-version: 2023-06-01
//!   content-type: application/json
//!
//!   {
//!     "model": "<model>",
//!     "max_tokens": 600,
//!     "system": "<system prompt>",
//!     "messages": [{ "role": "user", "content": "<request as JSON>" }]
//!   }
//!
//! The system prompt mirrors `super::claude_code::SYSTEM_PROMPT` —
//! tone rules (PRD §8.9) plus the §21 output schema. The provider
//! retries once with a stricter reminder if the first reply isn't
//! parseable as `InsightResponse`.

use async_trait::async_trait;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::error::AiError;
use super::types::{InsightRequest, InsightResponse};
use super::InsightProvider;

const MESSAGES_URL: &str = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION: &str = "2023-06-01";
const MAX_TOKENS: u32 = 600;

/// Default model. Haiku 4.5 is fast + cheap enough for short feedback.
pub const DEFAULT_MODEL: &str = "claude-haiku-4-5-20251001";

/// System prompt used by both this provider and the Claude Code CLI
/// provider — kept in lockstep so output quality matches across paths.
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

const RETRY_REMINDER: &str = "Return ONLY the JSON object. No markdown fences, no commentary, no prose outside the JSON.";

pub struct AnthropicProvider {
    api_key: String,
    model: String,
    http: Client,
}

impl AnthropicProvider {
    pub fn new(api_key: impl Into<String>) -> Self {
        Self::with_model(api_key, DEFAULT_MODEL)
    }

    pub fn with_model(api_key: impl Into<String>, model: impl Into<String>) -> Self {
        Self {
            api_key: api_key.into(),
            model: model.into(),
            http: Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .expect("reqwest client"),
        }
    }
}

#[async_trait]
impl InsightProvider for AnthropicProvider {
    async fn generate(&self, request: InsightRequest) -> Result<InsightResponse, AiError> {
        let user_content = serde_json::to_string(&request)
            .map_err(|e| AiError::Internal(format!("serialise request: {e}")))?;

        let text = self.call_messages(&user_content, None).await?;
        if let Ok(parsed) = parse_response_text(&text) {
            return Ok(parsed);
        }

        // Retry once with an explicit reminder — feed Claude back its
        // own (bad) reply so it can see what to fix.
        let retry_text = self
            .call_messages_with_history(&user_content, &text, RETRY_REMINDER)
            .await?;
        parse_response_text(&retry_text).map_err(|e| AiError::Parse(e.to_string()))
    }
}

impl AnthropicProvider {
    async fn call_messages(
        &self,
        user_content: &str,
        retry_reminder: Option<&str>,
    ) -> Result<String, AiError> {
        let mut messages = vec![Message {
            role: "user".into(),
            content: user_content.to_string(),
        }];
        if let Some(reminder) = retry_reminder {
            messages.push(Message {
                role: "user".into(),
                content: reminder.to_string(),
            });
        }
        let body = MessagesRequest {
            model: self.model.clone(),
            max_tokens: MAX_TOKENS,
            system: SYSTEM_PROMPT.to_string(),
            messages,
        };
        self.dispatch(&body).await
    }

    async fn call_messages_with_history(
        &self,
        user_content: &str,
        bad_assistant_reply: &str,
        reminder: &str,
    ) -> Result<String, AiError> {
        let body = MessagesRequest {
            model: self.model.clone(),
            max_tokens: MAX_TOKENS,
            system: SYSTEM_PROMPT.to_string(),
            messages: vec![
                Message {
                    role: "user".into(),
                    content: user_content.to_string(),
                },
                Message {
                    role: "assistant".into(),
                    content: bad_assistant_reply.to_string(),
                },
                Message {
                    role: "user".into(),
                    content: reminder.to_string(),
                },
            ],
        };
        self.dispatch(&body).await
    }

    async fn dispatch(&self, body: &MessagesRequest) -> Result<String, AiError> {
        let resp = self
            .http
            .post(MESSAGES_URL)
            .header("x-api-key", &self.api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .header("content-type", "application/json")
            .json(body)
            .send()
            .await
            .map_err(|e| AiError::Network(e.to_string()))?;

        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| AiError::Network(format!("read body: {e}")))?;

        if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
            return Err(AiError::Auth(format!("HTTP {status}: {text}")));
        }
        if status == StatusCode::TOO_MANY_REQUESTS {
            return Err(AiError::RateLimited(format!("HTTP {status}: {text}")));
        }
        if status.is_server_error() {
            return Err(AiError::Internal(format!("HTTP {status}: {text}")));
        }
        if !status.is_success() {
            return Err(AiError::Internal(format!("HTTP {status}: {text}")));
        }

        extract_assistant_text(&text)
    }
}

// ---------- Wire types ----------

#[derive(Debug, Serialize)]
struct MessagesRequest {
    model: String,
    max_tokens: u32,
    system: String,
    messages: Vec<Message>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Message {
    role: String,
    content: String,
}

// ---------- Response decoding ----------

/// Pull the assistant message's concatenated text content out of the
/// Anthropic envelope. The response shape is:
///
///   { "content": [{ "type": "text", "text": "..." }, ...], ... }
fn extract_assistant_text(body: &str) -> Result<String, AiError> {
    let v: Value = serde_json::from_str(body)
        .map_err(|e| AiError::Parse(format!("invalid JSON envelope: {e}")))?;
    let arr = v
        .get("content")
        .and_then(|c| c.as_array())
        .ok_or_else(|| AiError::Parse("missing content array".into()))?;
    let mut out = String::new();
    for block in arr {
        if block.get("type").and_then(|t| t.as_str()) == Some("text") {
            if let Some(t) = block.get("text").and_then(|x| x.as_str()) {
                out.push_str(t);
            }
        }
    }
    if out.is_empty() {
        return Err(AiError::Parse("no text blocks in response".into()));
    }
    Ok(out)
}

/// Parse the assistant text as an `InsightResponse`. Tolerates a leading
/// "```json" / "```" fence in case Claude slips one in despite the
/// instruction.
fn parse_response_text(text: &str) -> Result<InsightResponse, AiError> {
    let trimmed = strip_fence(text.trim());
    serde_json::from_str::<InsightResponse>(trimmed)
        .map_err(|e| AiError::Parse(format!("not InsightResponse: {e}")))
}

fn strip_fence(s: &str) -> &str {
    let s = s.trim();
    let s = s.strip_prefix("```json").unwrap_or(s);
    let s = s.strip_prefix("```").unwrap_or(s);
    let s = s.trim_start();
    let s = s.strip_suffix("```").unwrap_or(s);
    s.trim()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_well_formed_assistant_text() {
        let body = json!({
            "content": [
                { "type": "text", "text": "{\"headline\":\"Nice month.\",\"body\":\"Your income is up.\",\"tone\":\"celebratory\",\"suggestions\":[\"Save more.\"],\"flags\":[]}" }
            ]
        });
        let text = extract_assistant_text(&body.to_string()).unwrap();
        let parsed = parse_response_text(&text).unwrap();
        assert_eq!(parsed.headline, "Nice month.");
        assert_eq!(parsed.tone, "celebratory");
        assert_eq!(parsed.suggestions, vec!["Save more.".to_string()]);
    }

    #[test]
    fn tolerates_markdown_code_fences() {
        let fenced = "```json\n{\"headline\":\"x\",\"body\":\"y\",\"tone\":\"constructive\",\"suggestions\":[],\"flags\":[]}\n```";
        let parsed = parse_response_text(fenced).unwrap();
        assert_eq!(parsed.headline, "x");
    }

    #[test]
    fn rejects_non_json_text() {
        let err = parse_response_text("I think you're doing great!").unwrap_err();
        match err {
            AiError::Parse(_) => {}
            other => panic!("expected Parse, got {other:?}"),
        }
    }

    #[test]
    fn rejects_truncated_json_without_panic() {
        let truncated = "{\"headline\":\"x\",\"body\":\"y\",\"tone\":\"constructive\",\"suggestions\":[";
        let err = parse_response_text(truncated).unwrap_err();
        match err {
            AiError::Parse(_) => {}
            other => panic!("expected Parse, got {other:?}"),
        }
    }

    #[test]
    fn rejects_missing_content_envelope() {
        let body = json!({ "nope": true });
        assert!(extract_assistant_text(&body.to_string()).is_err());
    }

    #[test]
    fn concatenates_multiple_text_blocks() {
        let body = json!({
            "content": [
                { "type": "text", "text": "{\"headline\":\"x\"," },
                { "type": "text", "text": "\"body\":\"y\",\"tone\":\"constructive\",\"suggestions\":[],\"flags\":[]}" }
            ]
        });
        let text = extract_assistant_text(&body.to_string()).unwrap();
        let parsed = parse_response_text(&text).unwrap();
        assert_eq!(parsed.headline, "x");
        assert_eq!(parsed.body, "y");
    }
}
