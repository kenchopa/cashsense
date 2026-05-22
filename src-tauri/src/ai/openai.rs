//! OpenAI Chat Completions `InsightProvider`.
//!
//! Direct HTTP call to `https://api.openai.com/v1/chat/completions`
//! using the user-supplied API key. Coexists with the Anthropic and
//! Claude Code providers — pick whichever is configured in Settings.
//!
//! API contract (Chat Completions):
//!
//!   POST https://api.openai.com/v1/chat/completions
//!   Authorization: Bearer <key>
//!   content-type: application/json
//!
//!   {
//!     "model": "<model>",
//!     "max_tokens": 600,
//!     "response_format": { "type": "json_object" },
//!     "messages": [
//!       { "role": "system", "content": "<system prompt>" },
//!       { "role": "user",   "content": "<request as JSON>" }
//!     ]
//!   }
//!
//! `response_format: json_object` forces the model to emit valid JSON,
//! which removes the markdown-fence and stray-prose cases the
//! Anthropic provider has to retry around. We still validate against
//! `InsightResponse` and surface a `Parse` error if the shape is wrong.

use async_trait::async_trait;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::anthropic::SYSTEM_PROMPT;
use super::error::AiError;
use super::types::{InsightRequest, InsightResponse};
use super::InsightProvider;

const CHAT_URL: &str = "https://api.openai.com/v1/chat/completions";
const MAX_TOKENS: u32 = 600;

/// Default model. `gpt-4o-mini` is the cheap, structured-output-capable
/// pick — comparable price/quality tradeoff to Anthropic's Haiku.
pub const DEFAULT_MODEL: &str = "gpt-4o-mini";

const RETRY_REMINDER: &str =
    "Your previous reply was not parseable as the requested JSON schema. Return ONLY the JSON object — no markdown, no commentary, no extra fields.";

pub struct OpenAiProvider {
    api_key: String,
    model: String,
    http: Client,
}

impl OpenAiProvider {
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
impl InsightProvider for OpenAiProvider {
    async fn generate(&self, request: InsightRequest) -> Result<InsightResponse, AiError> {
        let user_content = serde_json::to_string(&request)
            .map_err(|e| AiError::Internal(format!("serialise request: {e}")))?;

        let text = self.call_chat(&user_content, None).await?;
        if let Ok(parsed) = parse_response_text(&text) {
            return Ok(parsed);
        }

        // Retry once with a stricter reminder and the prior reply fed
        // back as an assistant turn so the model can see what to fix.
        let retried = self.call_chat(&user_content, Some(&text)).await?;
        parse_response_text(&retried).map_err(|e| AiError::Parse(e.to_string()))
    }
}

impl OpenAiProvider {
    async fn call_chat(
        &self,
        user_content: &str,
        prior_bad_reply: Option<&str>,
    ) -> Result<String, AiError> {
        let mut messages = vec![
            json!({ "role": "system", "content": SYSTEM_PROMPT }),
            json!({ "role": "user",   "content": user_content }),
        ];
        if let Some(bad) = prior_bad_reply {
            messages.push(json!({ "role": "assistant", "content": bad }));
            messages.push(json!({ "role": "user", "content": RETRY_REMINDER }));
        }

        let body = json!({
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "response_format": { "type": "json_object" },
            "messages": messages,
        });

        let resp = self
            .http
            .post(CHAT_URL)
            .header("Authorization", format!("Bearer {}", self.api_key))
            .header("content-type", "application/json")
            .json(&body)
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

#[derive(Debug, Deserialize)]
struct ChatResponse {
    #[serde(default)]
    choices: Vec<Choice>,
}

#[derive(Debug, Deserialize)]
struct Choice {
    #[serde(default)]
    message: Option<ChatMessage>,
}

#[derive(Debug, Deserialize, Serialize)]
struct ChatMessage {
    role: String,
    content: String,
}

/// Pull the assistant's reply out of the Chat Completions envelope.
fn extract_assistant_text(body: &str) -> Result<String, AiError> {
    let resp: ChatResponse = serde_json::from_str(body)
        .map_err(|e| AiError::Parse(format!("invalid JSON envelope: {e}")))?;
    let content = resp
        .choices
        .into_iter()
        .next()
        .and_then(|c| c.message)
        .map(|m| m.content)
        .ok_or_else(|| AiError::Parse("no choices in response".into()))?;
    if content.trim().is_empty() {
        return Err(AiError::Parse("empty assistant content".into()));
    }
    Ok(content)
}

/// Parse the assistant text as an `InsightResponse`. Even with
/// `response_format=json_object` we defensively strip any leading
/// "```json" / "```" fence in case the model slips one in.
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
    fn parses_well_formed_chat_response() {
        let body = json!({
            "choices": [{
                "message": {
                    "role": "assistant",
                    "content": "{\"headline\":\"Nice work.\",\"body\":\"Income held steady.\",\"tone\":\"constructive\",\"suggestions\":[],\"flags\":[]}"
                }
            }]
        });
        let text = extract_assistant_text(&body.to_string()).unwrap();
        let parsed = parse_response_text(&text).unwrap();
        assert_eq!(parsed.headline, "Nice work.");
    }

    #[test]
    fn rejects_empty_assistant_content() {
        let body = json!({
            "choices": [{ "message": { "role": "assistant", "content": "" } }]
        });
        assert!(extract_assistant_text(&body.to_string()).is_err());
    }

    #[test]
    fn rejects_missing_choices() {
        let body = json!({ "id": "chatcmpl-x" });
        assert!(extract_assistant_text(&body.to_string()).is_err());
    }

    #[test]
    fn tolerates_unexpected_fence_in_content() {
        let fenced = "```json\n{\"headline\":\"x\",\"body\":\"y\",\"tone\":\"constructive\",\"suggestions\":[],\"flags\":[]}\n```";
        let parsed = parse_response_text(fenced).unwrap();
        assert_eq!(parsed.headline, "x");
    }
}
