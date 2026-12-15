// One error class carrying its HTTP status. Services throw it; route handlers
// (and later server actions) turn it into a response with describeError.
export class AppError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function describeError(err: unknown): { status: number; error: string } {
  if (err instanceof AppError) return { status: err.status, error: err.message };
  // Waited longer than busy_timeout for the write lock. Nothing was written.
  if (err instanceof Error && "code" in err && String(err.code).startsWith("SQLITE_BUSY")) {
    return { status: 503, error: "Server busy, try again" };
  }
  console.error(err);
  return { status: 500, error: "Something went wrong" };
}

// Runs a route handler body and returns its result as JSON, or the error as { error }.
export async function respond(fn: () => unknown, status = 200): Promise<Response> {
  try {
    return Response.json(await fn(), { status });
  } catch (err) {
    const { status, error } = describeError(err);
    return Response.json({ error }, { status });
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (body && typeof body === "object" && !Array.isArray(body)) return body;
  throw new AppError(400, "Body must be a JSON object");
}

export function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new AppError(404, "Not found");
  return id;
}

export function positiveInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new AppError(400, `${field} must be a whole number above 0`);
  }
  return value;
}
