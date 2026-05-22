//! Prompt fragments + schemas shared across scan providers.
//!
//! Each provider builds slightly different request shapes — Claude
//! Code references a file path so its Read tool can pick up the image,
//! while the Anthropic and OpenAI HTTP paths send the image inline as
//! a content block. The instructions + JSON schemas they all want
//! Claude/GPT to produce are the same, though, so this module
//! centralises them.

pub const RECEIPT_SCHEMA: &str = r#"{
  "merchant": string | null,
  "totalCents": integer | null,
  "currency": string | null,
  "date": string | null,
  "taxCents": integer | null,
  "lineItems": [
    { "description": string, "totalCents": integer, "quantity": number | null }
  ] | null
}"#;

pub const AUTO_SCHEMA: &str = r#"{
  "kind": "expense" | "income",
  "title": string | null,
  "amountCents": integer | null,
  "currency": string | null,
  "date": string | null,
  "taxCents": integer | null,
  "reference": string | null,
  "lineItems": [
    { "description": string, "totalCents": integer, "quantity": number | null }
  ] | null,
  "confidence": "high" | "medium" | "low"
}"#;

pub const INCOME_DOC_SCHEMA: &str = r#"{
  "source": string | null,
  "amountCents": integer | null,
  "currency": string | null,
  "date": string | null,
  "reference": string | null
}"#;

pub const RECEIPT_RULES: &str = concat!(
    "Rules:\n",
    "- If a field is not visible or unclear, use null. Do NOT invent values.\n",
    "- Convert all monetary amounts to integer minor units (e.g. 12.34 EUR -> 1234).\n",
    "- Currency must be the 3-letter ISO-4217 code (e.g. EUR, USD, GBP).\n",
    "- date is YYYY-MM-DD.\n",
    "- Output the JSON object and nothing else.",
);

pub const AUTO_RULES: &str = concat!(
    "Rules:\n",
    "- title = merchant name for expense, payer / issuer name for income.\n",
    "- taxCents and lineItems are expense-only; set to null for income.\n",
    "- reference is income-only (invoice / payslip number); set to null for expense.\n",
    "- If a field is not visible or unclear, use null. Do NOT invent values.\n",
    "- Convert all monetary amounts to integer minor units (e.g. 12.34 EUR -> 1234).\n",
    "- Currency must be the 3-letter ISO-4217 code (e.g. EUR, USD, GBP).\n",
    "- date is YYYY-MM-DD.\n",
    "- confidence reflects how confident you are in BOTH the classification ",
    "and the fields combined (\"low\" if the image is blurry or partial).\n",
    "- Output the JSON object and nothing else.",
);

pub const INCOME_DOC_RULES: &str = concat!(
    "Rules:\n",
    "- source = payer / issuer name.\n",
    "- reference = invoice or payslip number, if any.\n",
    "- If a field is not visible or unclear, use null. Do NOT invent values.\n",
    "- Convert amounts to integer minor units (e.g. 1234.56 -> 123456).\n",
    "- Currency must be the 3-letter ISO-4217 code.\n",
    "- date is YYYY-MM-DD.\n",
    "- Output the JSON object and nothing else.",
);

pub const AUTO_CLASSIFY_PREAMBLE: &str = concat!(
    "Classify the attached image as either:\n",
    "- \"expense\" (a receipt, bill, or invoice the user PAID), or\n",
    "- \"income\" (a payslip, freelance invoice the user ISSUED, deposit notice, ",
    "or other proof of money received).\n\n",
    "Then extract the structured fields. Output a SINGLE JSON object matching ",
    "this schema EXACTLY. Do not include prose, markdown fences, comments, ",
    "or any text outside the JSON object.",
);

pub const RECEIPT_PREAMBLE: &str = concat!(
    "Extract structured data from the attached receipt image. ",
    "Output a SINGLE JSON object matching this schema EXACTLY. ",
    "Do not include prose, markdown fences, comments, or any text outside the JSON object.",
);

pub const INCOME_DOC_PREAMBLE: &str = concat!(
    "Extract structured data from the attached income document image ",
    "(payslip, invoice, freelance bill). ",
    "Output a SINGLE JSON object matching this schema EXACTLY. ",
    "Do not include prose, markdown fences, comments, or any text outside the JSON object.",
);
