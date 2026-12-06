import { BRAND } from "./brand";
import { aiRetentionDays, BACKUP_DAYS } from "./retention";

/**
 * The privacy notice shown at /privacy and on the consent screen, kept in one place.
 *
 * Change NOTICE_VERSION whenever the wording below changes in substance: every user is
 * then asked to read and accept the new notice at their next visit, and the consent
 * ledger records which version each person agreed to.
 *
 * The wording depends on who runs Claude (AI_PROVIDER, see lib/ai/client.ts): Bedrock's
 * India profile keeps AI processing in India, while Anthropic's own API runs it in the
 * United States. Each set-up therefore has its own notice version.
 */
const AI_IN_INDIA = process.env.AI_PROVIDER === "bedrock";

// 2026-12-06: how long AI questions and answers are kept and how they are deleted, and where
// data is stored on the Lightsail servers.
export const NOTICE_VERSION = AI_IN_INDIA ? "2026-12-06-bedrock" : "2026-12-06";

/** Who users write to about their data. Set PRIVACY_CONTACT to a name and email address. */
export function privacyContact(): string {
  return process.env.PRIVACY_CONTACT?.trim() || `the dashboard administrator at ${BRAND.name}`;
}

export type NoticeSection = { heading: string; paragraphs?: string[]; items?: string[] };

export function noticeSections(): NoticeSection[] {
  const contact = privacyContact();
  const aiDays = aiRetentionDays();
  return [
    {
      heading: "Who is responsible",
      paragraphs: [
        `${BRAND.legalName} decides why and how personal data is used in ${BRAND.product} (it is the Data Fiduciary under India's Digital Personal Data Protection Act, 2023). Stair Digital builds and operates the dashboard on its instructions as a Data Processor. ${
          AI_IN_INDIA
            ? "Amazon Web Services supplies the hosting and the AI model service."
            : "Amazon Web Services supplies the hosting, and Anthropic supplies the AI model service."
        }`,
      ],
    },
    {
      heading: "What we hold about you",
      items: [
        "Your account: name, work email address, designation, role, and a one-way hash of your password (never the password itself).",
        "Your activity: sign-ins and sign-outs, reports you upload, open, download or export, your use of the AI assistant (when, and which reports it drew on, but not what you asked), changes to accounts, and your consent decisions, each with the date, time, network address and browser.",
        "Your questions to the AI assistant and the answers it gave, and the amount of AI processing each one used.",
      ],
    },
    {
      heading: "Why we hold it",
      items: [
        "To let authorised people sign in and to keep everyone else out.",
        "To keep a reliable record of who saw and changed board material, which the Company needs for security and audit.",
        "To answer your questions about the reports, and so that an answer can be checked if it is questioned.",
      ],
      paragraphs: ["It is not used for marketing, is not sold, and is not used to build a profile of you."],
    },
    {
      heading: "How the AI is used",
      paragraphs: [
        AI_IN_INDIA
          ? "Reports and your questions are read by an Anthropic Claude model that runs inside Amazon Bedrock in AWS's India regions (Mumbai and Hyderabad). Under AWS's terms, this content is not used to train any AI model and is not shared with the model provider."
          : "Reports and your questions are read by an Anthropic Claude model through Anthropic's own service, in the United States: each report or question is sent there to be read, and the answer comes back. Anthropic does not use this content to train its models. It deletes it within 30 days, unless the law requires it to keep it longer or its safety systems flag the request as possible misuse, in which case it may keep it for up to two years.",
        "AI summaries can be wrong. Every finding links to the page of the original report so that it can be checked.",
      ],
    },
    {
      heading: "Where it is kept and how it is protected",
      items: [
        AI_IN_INDIA
          ? "All data is stored in AWS's Mumbai region, in India. Backups and AI processing also stay in India."
          : "All data is stored in AWS's Mumbai region, in India, and so are the backups. The only step outside India is the AI reading described above, which takes place in the United States.",
        "Everything travels over HTTPS (TLS). Everything stored is on disks in Mumbai that AWS encrypts, with keys AWS manages, and so are the backups.",
        "The database cannot be reached from the internet: only the dashboard application, on the same server, can connect to it. Every access to board material is logged.",
      ],
    },
    {
      heading: "How long it is kept",
      paragraphs: [
        "Your account is kept while you are an authorised user. Activity records are kept for at least one year, as the law requires, and then removed unless the Company must keep them longer. Reports stay until an administrator deletes them.",
        `Your questions to the AI assistant and its answers are deleted automatically after ${aiDays} days, and from the backups within a further ${BACKUP_DAYS} days. An administrator can delete them sooner, and they are deleted when your account is removed. After that, only the date and the amount of AI processing used are kept. The current conversation is also kept in your browser tab until you close it or sign out.`,
      ],
    },
    {
      heading: "Your rights",
      items: [
        "Ask for a summary of the personal data held about you and how it has been used.",
        "Ask for it to be corrected, completed or updated.",
        "Ask for it to be erased when it is no longer needed.",
        "Withdraw your consent at any time from the Privacy page of your account. Access to the dashboard then stops, because it cannot work without an account and an access record.",
        "Name another person to exercise these rights if you are unable to.",
      ],
      paragraphs: [
        `To use any of these rights, or to raise a concern, write to ${contact}. You will receive a reply within 30 days. If you are not satisfied with the reply, you may complain to the Data Protection Board of India.`,
      ],
    },
  ];
}
