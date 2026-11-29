export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown[],
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}
