import crypto from "node:crypto";
import { msg } from "./uiLanguage.js";

const REQUIRED_GOOGLE_FIELDS = ["client_email", "private_key", "project_id"];
const PEM_BEGIN = "-----BEGIN PRIVATE KEY-----";
const PEM_END = "-----END PRIVATE KEY-----";

export class CredentialFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = "CredentialFormatError";
  }
}

export function parseGoogleServiceAccount(rawText, filePath) {
  let parsed;
  try {
    const cleaned = String(rawText || "").replace(/^\uFEFF/, "");
    parsed = JSON.parse(cleaned);
  } catch {
    throw new CredentialFormatError(
      msg(
        "无法解析 JSON 文件，请确认这是 Google 服务账号密钥",
        "Cannot parse JSON file; verify this is a valid Google Service Account key"
      )
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CredentialFormatError(
      msg("JSON 内容不是有效的服务账号对象", "JSON content is not a valid Service Account object")
    );
  }

  const missing = REQUIRED_GOOGLE_FIELDS.filter(
    (field) => typeof parsed[field] !== "string" || !parsed[field].trim()
  );
  if (missing.length > 0) {
    throw new CredentialFormatError(
      msg(
        `服务账号 JSON 缺少字段：${missing.join(", ")}`,
        `Service Account JSON is missing required field(s): ${missing.join(", ")}`
      )
    );
  }

  if (parsed.type && parsed.type !== "service_account") {
    throw new CredentialFormatError(
      msg(
        `期望 type=service_account，当前为 ${parsed.type}`,
        `Expected type=service_account, got ${parsed.type}`
      )
    );
  }

  if (!parsed.private_key.includes(PEM_BEGIN)) {
    throw new CredentialFormatError(
      msg("private_key 字段不是合法 PEM 格式", "private_key field is not a valid PEM private key")
    );
  }

  try {
    crypto.createPrivateKey(parsed.private_key);
  } catch {
    throw new CredentialFormatError(
      msg(
        "private_key 私钥无法解析，可能已损坏或被截断",
        "private_key could not be parsed; it may be corrupted or truncated"
      )
    );
  }

  return { value: parsed, fileName: filePath };
}

export function parseAppleP8(rawText) {
  const trimmed = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!trimmed.startsWith(PEM_BEGIN) || !trimmed.endsWith(PEM_END)) {
    throw new CredentialFormatError(
      msg(".p8 文件不是合法的 PKCS#8 PEM 私钥", ".p8 file is not a valid PKCS#8 PEM private key")
    );
  }

  const body = trimmed.slice(PEM_BEGIN.length, -PEM_END.length).replace(/\s/g, "");
  if (body.length < 40 || !/^[A-Za-z0-9+/=]+$/.test(body)) {
    throw new CredentialFormatError(
      msg(".p8 私钥内容损坏或被截断", ".p8 private key body is corrupted or truncated")
    );
  }

  try {
    crypto.createPrivateKey(trimmed);
  } catch {
    throw new CredentialFormatError(
      msg(
        ".p8 私钥无法解析，请确认未损坏或截断",
        ".p8 private key could not be parsed; verify it is not corrupted or truncated"
      )
    );
  }

  return { value: trimmed };
}
