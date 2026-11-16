import "server-only";
import { getSql, toBuffer } from "./db";

/**
 * PDFs are stored in the database as 2 MB rows: each browser upload request and each
 * query stays small, and a failed part can be retried without resending the file.
 */
export const CHUNK_BYTES = 2 * 1024 * 1024;

/**
 * The whole PDF travels to Claude in one request, base64 encoded (about 4/3 of the file).
 * Amazon Bedrock accepts 20 MB per request, which puts its ceiling near 15 MB; 14 MB leaves
 * room for the prompt. Anthropic's own API accepts 32 MB, so 20 MB is safe there.
 */
export const MAX_PDF_BYTES = (process.env.AI_PROVIDER === "bedrock" ? 14 : 20) * 1024 * 1024;
export const MAX_PDF_PAGES = 300;

export async function saveChunk(reportId: number, index: number, data: Buffer): Promise<void> {
  await getSql()`
    INSERT INTO report_chunks (report_id, idx, data) VALUES (${reportId}, ${index}, ${data})
    ON CONFLICT (report_id, idx) DO UPDATE SET data = EXCLUDED.data`;
}

export async function storedChunkCount(reportId: number): Promise<number> {
  const rows = await getSql()`SELECT COUNT(*)::int AS n FROM report_chunks WHERE report_id = ${reportId}`;
  return rows[0].n as number;
}

async function readChunk(reportId: number, index: number): Promise<Buffer> {
  const rows = await getSql()`SELECT data FROM report_chunks WHERE report_id = ${reportId} AND idx = ${index}`;
  if (rows.length === 0) throw new Error(`Part ${index + 1} of the stored PDF is missing`);
  return toBuffer(rows[0].data);
}

/** The whole PDF, one chunk query at a time. */
export async function readPdf(reportId: number, chunkCount: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  for (let i = 0; i < chunkCount; i++) parts.push(await readChunk(reportId, i));
  return Buffer.concat(parts);
}

/** Streams the PDF to the browser without holding the whole file in memory. */
export function streamPdf(reportId: number, chunkCount: number): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index >= chunkCount) {
        controller.close();
        return;
      }
      try {
        controller.enqueue(new Uint8Array(await readChunk(reportId, index++)));
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

export async function deleteChunks(reportId: number): Promise<void> {
  await getSql()`DELETE FROM report_chunks WHERE report_id = ${reportId}`;
}
