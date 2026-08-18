/**
 * Environment variables whose values are redacted out of diagnostic text.
 *
 * cl-openwiki does not manage provider credentials itself — Claude Code owns
 * authentication — but a spawned process still runs inside the user's shell, so
 * anything echoed back into a wiki page or an error message is scrubbed first.
 */
const SECRET_ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "GEMINI_API_KEY",
  "GITHUB_TOKEN",
  "LANGSMITH_API_KEY",
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
];

/**
 * Removes credentials from text before it is shown or persisted.
 *
 * Any error message, tool output, or response body that could carry a
 * credential passes through here first. It removes the exact values of secrets
 * set in the environment, then anything matching a known key or token shape.
 */
export function sanitizeDiagnosticText(value: string): string {
  let sanitized = value;

  for (const key of SECRET_ENV_KEYS) {
    const secret = process.env[key];

    if (secret && secret.length > 0) {
      sanitized = sanitized.split(secret).join(`[REDACTED:${key}]`);
    }
  }

  return sanitized
    .replace(
      /(Incorrect API key provided:\s*)([^\s.]+)/giu,
      "$1[REDACTED:API_KEY]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gu, "Bearer [REDACTED]")
    .replace(/\bsk-ant-[A-Za-z0-9_-]+/gu, "[REDACTED:ANTHROPIC_API_KEY]")
    .replace(/\bsk-or-v1-[A-Za-z0-9_-]+/gu, "[REDACTED:OPENROUTER_API_KEY]")
    .replace(/\bsk-[A-Za-z0-9_-]+/gu, "[REDACTED:API_KEY]")
    .replace(/\bls[v_][A-Za-z0-9_-]+/gu, "[REDACTED:LANGSMITH_API_KEY]");
}
