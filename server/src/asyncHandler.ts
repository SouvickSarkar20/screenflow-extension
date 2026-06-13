import type { NextFunction, Request, RequestHandler, Response } from "express"

/**
 * Wraps an async Express handler so rejected promises are forwarded to the
 * error-handling middleware. Express 4 does not do this automatically.
 */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next)
  }
}
