import type { App } from "aws-cdk-lib";

/**
 * Deployment settings, passed on the command line as `-c name=value` or kept in
 * cdk.context.json (which is gitignored, so names and addresses stay out of the repo).
 */
export type Config = {
  /** The address users open, for example board.example.com. Its DNS must be pointed at the load balancer. */
  domainName: string;
  /** An ACM certificate that already exists in ap-south-1. Without it the stack requests one and waits for DNS validation. */
  certificateArn?: string;
  /** Email address the first super admin signs in with. */
  superAdminEmail: string;
  superAdminName: string;
  /** Shown in the privacy notice as the person to write to, for example "Name, Title (email)". */
  privacyContact?: string;
  maxUsers: number;
  /**
   * Who runs Claude. "bedrock" (default): Amazon Bedrock's India inference profile, so AI
   * processing stays in India. "anthropic": Anthropic's own API with inference pinned to the
   * United States; its API key is kept in Secrets Manager. The privacy notice follows this choice.
   */
  aiProvider: "bedrock" | "anthropic";
  /** Bedrock inference profile (aiProvider=bedrock only). The default keeps inference inside India (Mumbai and Hyderabad). */
  bedrockModelId: string;
  /** Comma-separated CIDR ranges. When set, only these addresses can reach the site at all. */
  allowedCidrs: string[];
  /** Receives alarms (site down, errors, database storage). Optional. */
  alertEmail?: string;
  /** A second database copy in another Mumbai data centre with automatic failover. Roughly doubles the database cost. */
  multiAz: boolean;
  /** Turn off if the account already has GuardDuty or a CloudTrail trail (each can exist only once). */
  enableGuardDuty: boolean;
  enableCloudTrail: boolean;
  postgresMajorVersion: string;
};

function aiProvider(value: string | undefined): Config["aiProvider"] {
  if (value === undefined || value === "bedrock") return "bedrock";
  if (value === "anthropic") return "anthropic";
  throw new Error(`Setting "aiProvider" must be "bedrock" or "anthropic", not "${value}".`);
}

function flag(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === "") return fallback;
  return value === true || value === "true" || value === "1";
}

export function readConfig(app: App): Config {
  const get = (name: string): string | undefined => {
    const v = app.node.tryGetContext(name);
    return v === undefined || v === null || v === "" ? undefined : String(v);
  };
  const required = (name: string): string => {
    const v = get(name);
    if (!v) throw new Error(`Missing setting "${name}". Pass it as: -c ${name}=VALUE (see infra/README.md).`);
    return v;
  };
  return {
    domainName: required("domainName").toLowerCase(),
    certificateArn: get("certificateArn"),
    superAdminEmail: required("superAdminEmail").toLowerCase(),
    superAdminName: get("superAdminName") ?? "Super Admin",
    privacyContact: get("privacyContact"),
    maxUsers: Number(get("maxUsers") ?? 5),
    aiProvider: aiProvider(get("aiProvider")),
    bedrockModelId: get("bedrockModelId") ?? "in.anthropic.claude-sonnet-5",
    allowedCidrs: (get("allowedCidrs") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    alertEmail: get("alertEmail"),
    multiAz: flag(get("multiAz"), false),
    enableGuardDuty: flag(get("enableGuardDuty"), true),
    enableCloudTrail: flag(get("enableCloudTrail"), true),
    postgresMajorVersion: get("postgresMajorVersion") ?? "17",
  };
}
