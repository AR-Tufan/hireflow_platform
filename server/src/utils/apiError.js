export class ApiError extends Error {
  constructor(statusCode, message, details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace?.(this, ApiError);
  }
}

export const badRequest = (message, details) => new ApiError(400, message, details);
export const unauthorized = (message = 'Not authorized to access this resource') =>
  new ApiError(401, message);
export const forbidden = (message = 'You do not have permission to perform this action') =>
  new ApiError(403, message);
export const notFound = (message = 'Resource not found') => new ApiError(404, message);
export const conflict = (message = 'Resource already exists') => new ApiError(409, message);
export const tooManyRequests = (message = 'Too many requests. Please try again later') =>
  new ApiError(429, message);
