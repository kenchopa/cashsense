//! OpenAI Chat Completions scan provider (vision).
//!
//! Sends the attachment bytes inline as an `image_url` content block
//! (with a `data:` URL). Uses a vision-capable model so the request
//! works in one shot. Same JSON output contracts as the other scan
//! providers — schemas in `super::prompts`, response mapping in
//! `super::mappers`.

use async_trait::async_trait;
use base64::{engine::general_purpose, Engine as _};
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};

use super::mappers::{document_from_value, income_doc_from_value, receipt_from_value};
use super::prompts;
use super::types::{ScannedDocument, StructuredIncomeDoc, StructuredReceipt};
use super::{ScanError, ScanProvider};

const CHAT_URL: &str = "https://api.openai.com/v1/chat/completions";
const MAX_TOKENS: u32 = 1024;
/// `gpt-4o-mini` is the cheap default with reliable vision quality
/// for receipts. The user can swap in something larger via a future
/// setting if needed.
pub const DEFAULT_MODEL: &str = "gpt-4o-mini";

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
        let data_url = format!("data:{supported_mime};base64,{b64}");

        let body = json!({
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "response_format": { "type": "json_object" },
            "messages": [{
                "role": "user",
                "content": [
                    { "type": "text", "text": prompt_text },
                    { "type": "image_url", "image_url": { "url": data_url } }
                ]
            }]
        });

        let resp = self
            .http
            .post(CHAT_URL)
            .header("Authorization", format!("Bearer {}", self.api_key))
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
impl ScanProvider for OpenAiProvider {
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

/// OpenAI accepts JPEG, PNG, GIF, and WebP for vision inputs. HEIC
/// and PDF need to be converted client-side.
fn normalize_mime(mime: &str) -> Result<&'static str, ScanError> {
    match mime {
        "image/jpeg" | "image/jpg" => Ok("image/jpeg"),
        "image/png" => Ok("image/png"),
        "image/webp" => Ok("image/webp"),
        "image/gif" => Ok("image/gif"),
        "image/heic" => Err(ScanError::NotConfigured(
            "HEIC isn't supported by the OpenAI API — export the photo as JPEG or PNG first.".into(),
        )),
        "application/pdf" => Err(ScanError::NotConfigured(
            "PDFs aren't supported by the OpenAI API — convert the page to a JPEG or PNG first.".into(),
        )),
        other => Err(ScanError::NotConfigured(format!(
            "unsupported image type for OpenAI: {other}"
        ))),
    }
}

/// Pull the assistant's reply out of the Chat Completions envelope.
fn extract_assistant_text(body: &str) -> Result<String, ScanError> {
    let v: Value = serde_json::from_str(body)
        .map_err(|e| ScanError::Parse(format!("invalid JSON envelope: {e}")))?;
    let content = v
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .ok_or_else(|| ScanError::Parse("no choices in response".into()))?;
    if content.trim().is_empty() {
        return Err(ScanError::Parse("empty assistant content".into()));
    }
    Ok(content.to_string())
}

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
        assert_eq!(normalize_mime("image/png").unwrap(), "image/png");
        assert_eq!(normalize_mime("image/webp").unwrap(), "image/webp");
        assert_eq!(normalize_mime("image/gif").unwrap(), "image/gif");
    }

    #[test]
    fn normalize_mime_rejects_heic_and_pdf() {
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
    fn extract_assistant_text_pulls_first_choice() {
        let body = serde_json::json!({
            "choices": [{
                "message": {
                    "role": "assistant",
                    "content": "{\"merchant\":\"Acme\"}"
                }
            }]
        });
        let s = extract_assistant_text(&body.to_string()).unwrap();
        assert_eq!(s, r#"{"merchant":"Acme"}"#);
    }

    #[test]
    fn parse_inner_json_handles_fenced_response() {
        let v = parse_inner_json("```json\n{\"merchant\":\"Cee\"}\n```").unwrap();
        assert_eq!(v["merchant"], "Cee");
    }
}
