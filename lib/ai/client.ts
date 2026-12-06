import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import { AppError } from "../log";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

function effort(raw: string | undefined, fallback: Effort): Effort {
  return raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh" || raw === "max" ? raw : fallback;
}

/**
 * Where Claude runs.
 *
 *  - "bedrock": Amazon Bedrock in Mumbai, called with the container's own IAM role, so there
 *    is no API key to store or leak. The model id is an India inference profile ("in."
 *    prefix), which keeps every request inside AWS's Mumbai and Hyderabad regions. AWS does
 *    not use this content to train models or share it with Anthropic.
 *  - "anthropic": Anthropic's own API with ANTHROPIC_API_KEY, for local development or for
 *    an AWS deployment set up with aiProvider=anthropic. Every request pins inference to the
 *    United States (REQUEST_OPTIONS below), which is what the privacy notice tells users.
 */
export const PROVIDER: "bedrock" | "anthropic" = process.env.AI_PROVIDER === "bedrock" ? "bedrock" : "anthropic";

const INDIA_PROFILE = "in.anthropic.claude-sonnet-5";

export const MODEL =
  PROVIDER === "bedrock"
    ? process.env.BEDROCK_MODEL_ID || INDIA_PROFILE
    : process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
export const EXTRACTION_EFFORT = effort(process.env.EXTRACTION_EFFORT, "medium");
export const CHAT_EFFORT = effort(process.env.CHAT_EFFORT, "medium");

/**
 * Request fields for Anthropic's own API (Bedrock takes none).
 *
 *  - inference_geo "us": the request runs only on US infrastructure (priced at 1.1 times the
 *    standard rate). Without it Anthropic may run it in any country, and the privacy notice
 *    could not say where AI processing happens. Keep lib/privacy.ts in step with this value.
 *
 * Only features that zero data retention covers are used: PDFs go inside the Messages API request
 * itself, and nothing uses the Files API, Message Batches, code execution, the MCP connector or
 * server-side fallback. Keep it that way, so the account can be put on zero data retention.
 */
export const REQUEST_OPTIONS: { inference_geo?: string } = PROVIDER === "bedrock" ? {} : { inference_geo: "us" };

/** The region every Anthropic API request must report back, or null when Bedrock is used. */
export const REQUIRED_GEO: string | null = REQUEST_OPTIONS.inference_geo ?? null;

/**
 * Logs where Anthropic says a call was processed (usage.inference_geo) and warns if it was not
 * the region asked for. Returns the region, which is also saved with each question and report.
 * Bedrock does not report one; its India profile is enforced in anthropic() below instead.
 */
export function noteRegion(kind: string, usage: { inference_geo?: string | null }): string | null {
  const geo = usage.inference_geo ?? null;
  if (PROVIDER === "bedrock") {
    console.info(`AI ${kind}: processed through the Amazon Bedrock India profile`);
  } else if (geo === REQUIRED_GEO) {
    console.info(`AI ${kind}: processed in ${geo}`);
  } else {
    console.warn(`AI ${kind}: Anthropic reported processing region "${geo ?? "none"}", expected "${REQUIRED_GEO}"`);
  }
  return geo;
}

/** The part of the SDK this app uses, which both clients provide. */
type Claude = { beta: { messages: Pick<Anthropic["beta"]["messages"], "stream"> } };

let client: Claude | null = null;

export function aiConfigured(): boolean {
  return PROVIDER === "bedrock" || !!process.env.ANTHROPIC_API_KEY;
}

export function anthropic(): Claude {
  if (client) return client;
  if (PROVIDER === "bedrock") {
    // Second lock on data residency (the first is the IAM policy, which allows India profiles only).
    if (!MODEL.startsWith("in.") && process.env.BEDROCK_ALLOW_NON_INDIA !== "1") {
      throw new AppError(`BEDROCK_MODEL_ID "${MODEL}" is not an India inference profile. Use an id that starts with "in.".`);
    }
    client = new AnthropicBedrock({
      awsRegion: process.env.BEDROCK_REGION || process.env.AWS_REGION || "ap-south-1",
      // Always sign with the IAM role; never pick up a long-lived bearer token from the environment.
      apiKey: null,
      maxRetries: 3,
    });
    return client;
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new AppError("ANTHROPIC_API_KEY is not set. Add it to .env.local, or set AI_PROVIDER=bedrock to use Amazon Bedrock.");
  }
  client = new Anthropic({ maxRetries: 3 });
  return client;
}

/** What to tell a board member when a Claude call fails. */
export function friendlyAiError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return PROVIDER === "bedrock"
      ? "The AI service refused access. The administrator needs to check that Claude is enabled in Amazon Bedrock for this AWS account."
      : "The AI service refused the API key. The administrator needs to update ANTHROPIC_API_KEY.";
  }
  if (err instanceof Anthropic.RateLimitError) return "The AI service is at its usage limit right now. Try again in a minute.";
  if (err instanceof Anthropic.BadRequestError) return `The AI service rejected the request: ${err.message}`;
  if (err instanceof Anthropic.InternalServerError) return "The AI service had a temporary problem. Try again in a minute.";
  if (err instanceof Anthropic.APIConnectionTimeoutError) return "The AI service took too long to respond. Try again.";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the AI service. Check the network connection and try again.";
  if (err instanceof Anthropic.APIError) return `The AI service returned an error (${err.status ?? "unknown"}). Try again shortly.`;
  return err instanceof Error ? err.message : String(err);
}
