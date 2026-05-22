//! Anthropic Messages API scan provider.
//!
//! Sends the attachment bytes inline as an `image` content block.
//! Same JSON output contracts as the Claude Code CLI provider —
//! pieces of the prompt live in `super::prompts`, and the
//! response-to-struct mapping in `super::mappers`.
//!
//! API contract: PRD §15 still applies, but for scanning we DO send
//! the user's image — that's the point. Aggregation-only privacy is
//! a per-pipeline rule; the AI feedback pipeline preserves it.

use async_trait::async_trait;
use base64::{engine::general_purpose, Engine as _};
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};

use super::mappers::{document_from_value, income_doc_from_value, receipt_from_value};
use super::prompts;
use super::types::{ScannedDocument, StructuredIncomeDoc, StructuredReceipt};
use super::{ScanError, ScanProvider};

const MESSAGES_URL: &str = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION: &str = "2023-06-01";
const MAX_TOKENS: u32 = 1024;
/// Sonnet 4.6 is the cheapest model with reliable vision quality for
/// receipt extraction. Haiku is faster but loses on dense receipts.
pub const DEFAULT_MODEL: &str = "claude-sonnet-4-6";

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
                .timeout(std::time::Duration::from_secs(60))
                .build()
                .expect("reqwest client"),
        }
    }

    async fn extract_json(
        &self,
        bytes: &[u8],
        mime_type: &str,
        prompt_text: &str,
    ) -> Result<Value, ScanError> {
        let supported_mime = normalize_mime(mime_type)?;
        let b64 = general_purpose::STANDARD.encode(bytes);

        let body = json!({
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "messages": [{
                "role": "user",
                "content": [
                    { "type": "image", "source": { "type": "base64", "media_type": supported_mime, "data": b64 } },
                    { "type": "text",  "text": prompt_text }
                ]
            }]
        });

        let resp = self
            .http
            .post(MESSAGES_URL)
            .header("x-api-key", &self.api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .header("content-type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|e| ScanError::Network(e.to_string()))?;

        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| ScanError::Network(format!("read body: {e}")))?;

        if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
            return Err(ScanError::Auth(format!("HTTP {status}: {text}")));
        }
        if status == StatusCode::TOO_MANY_REQUESTS {
            return Err(ScanError::RateLimited(format!("HTTP {status}: {text}")));
        }
        if !status.is_success() {
            return Err(ScanError::Internal(format!("HTTP {status}: {text}")));
        }

        let assistant = extract_assistant_text(&text)?;
        parse_inner_json(&assistant)
    }
}

#[async_trait]
impl ScanProvider for AnthropicProvider {
    async fn extract_receipt(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<StructuredReceipt, ScanError> {
        let prompt = format!(
            "{preamble}\n\n{schema}\n\n{rules}",
            preamble = prompts::RECEIPT_PREAMBLE,
            schema = prompts::RECEIPT_SCHEMA,
            rules = prompts::RECEIPT_RULES,
        );
        let inner = self.extract_json(bytes, mime_type, &prompt).await?;
        receipt_from_value(inner)
    }

    async fn extract_income_doc(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<StructuredIncomeDoc, ScanError> {
        let prompt = format!(
            "{preamble}\n\n{schema}\n\n{rules}",
            preamble = prompts::INCOME_DOC_PREAMBLE,
            schema = prompts::INCOME_DOC_SCHEMA,
            rules = prompts::INCOME_DOC_RULES,
        );
        let inner = self.extract_json(bytes, mime_type, &prompt).await?;
        income_doc_from_value(inner)
    }

    async fn extract_document(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<ScannedDocument, ScanError> {
        let prompt = format!(
            "{preamble}\n\n{schema}\n\n{rules}",
            preamble = prompts::AUTO_CLASSIFY_PREAMBLE,
            schema = prompts::AUTO_SCHEMA,
            rules = prompts::AUTO_RULES,
        );
        let inner = self.extract_json(bytes, mime_type, &prompt).await?;
        document_from_value(inner)
    }
}

/// Anthropic's API only accepts a known set of media types for image
/// blocks. Map our internal mime list onto that subset and reject the
/// rest with a friendly `NotConfigured` so the frontend can surface
/// "use a JPG/PNG/WebP/GIF".
fn normalize_mime(mime: &str) -> Result<&'static str, ScanError> {
    match mime {
        "image/jpeg" | "image/jpg" => Ok("image/jpeg"),
        "image/png" => Ok("image/png"),
        "image/webp" => Ok("image/webp"),
        "image/gif" => Ok("image/gif"),
        // Anthropic doesn't currently accept HEIC or PDF for image
        // blocks — surface that clearly.
        "image/heic" => Err(ScanError::NotConfigured(
            "HEIC isn't supported by the Anthropic API — export the photo as JPEG or PNG first.".into(),
        )),
        "application/pdf" => Err(ScanError::NotConfigured(
            "PDFs aren't supported by the Anthropic API — convert the page to a JPEG or PNG first.".into(),
        )),
        other => Err(ScanError::NotConfigured(format!(
            "unsupported image type for Anthropic: {other}"
        ))),
    }
}

/// Pull the concatenated text content out of the Anthropic envelope.
fn extract_assistant_text(body: &str) -> Result<String, ScanError> {
    let v: Value = serde_json::from_str(body)
        .map_err(|e| ScanError::Parse(format!("invalid JSON envelope: {e}")))?;
    let arr = v
        .get("content")
        .and_then(|c| c.as_array())
        .ok_or_else(|| ScanError::Parse("missing content array".into()))?;
    let mut out = String::new();
    for block in arr {
        if block.get("type").and_then(|t| t.as_str()) == Some("text") {
            if let Some(t) = block.get("text").and_then(|x| x.as_str()) {
                out.push_str(t);
            }
        }
    }
    if out.is_empty() {
        return Err(ScanError::Parse("no text blocks in response".into()));
    }
    Ok(out)
}

/// Tolerate a `\`\`\`json` fence and prose around the JSON object —
/// same defensive approach as the AI insights path.
fn parse_inner_json(text: &str) -> Result<Value, ScanError> {
    let trimmed = text.trim();
    let cleaned = crate::claude_cli::strip_code_fences(trimmed);
    let json_text =
        crate::claude_cli::extract_first_json_object(&cleaned).unwrap_or(cleaned);
    serde_json::from_str::<Value>(&json_text)
        .map_err(|e| ScanError::Parse(format!("inner JSON: {e}; raw: {json_text}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_mime_accepts_supported_types() {
        assert_eq!(normalize_mime("image/jpeg").unwrap(), "image/jpeg");
        assert_eq!(normalize_mime("image/jpg").unwrap(), "image/jpeg");
        assert_eq!(normalize_mime("image/png").unwrap(), "image/png");
        assert_eq!(normalize_mime("image/webp").unwrap(), "image/webp");
        assert_eq!(normalize_mime("image/gif").unwrap(), "image/gif");
    }

    #[test]
    fn normalize_mime_rejects_heic_and_pdf_with_friendly_messages() {
        assert!(matches!(
            normalize_mime("image/heic"),
            Err(ScanError::NotConfigured(_))
        ));
        assert!(matches!(
            normalize_mime("application/pdf"),
            Err(ScanError::NotConfigured(_))
        ));
    }

    #[test]
    fn extract_assistant_text_concatenates_text_blocks() {
        let body = serde_json::json!({
            "content": [
                { "type": "text", "text": "{\"merchant\":" },
                { "type": "text", "text": "\"Acme\"}" }
            ]
        });
        let s = extract_assistant_text(&body.to_string()).unwrap();
        assert_eq!(s, r#"{"merchant":"Acme"}"#);
    }

    #[test]
    fn parse_inner_json_handles_fenced_response() {
        let v = parse_inner_json("```json\n{\"merchant\":\"Bee\"}\n```").unwrap();
        assert_eq!(v["merchant"], "Bee");
    }
}
