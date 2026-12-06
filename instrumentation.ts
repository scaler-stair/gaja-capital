/**
 * Runs once when the server starts. Errors that reach the console without going through
 * lib/log.ts (an unhandled error in a route, which Next.js prints itself) are reduced to their
 * kind and codes, so a database error can never write a row of board data into the logs.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installSafeConsole } = await import("./lib/log");
  installSafeConsole();
}
