import { applyDecorators } from "@nestjs/common";
import { ApiHeader, ApiResponse } from "@nestjs/swagger";
import { ApiErrorDto } from "./api-error.dto";

export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";

// Documents the Idempotency-Key request header.
export function ApiIdempotencyKeyHeader(required: boolean): MethodDecorator {
  return ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required,
    description: required
      ? "Required, at most 255 characters. A retry with the same key and the same request gets the stored response back with the Idempotent-Replayed: true header. The same key with a different request returns 422."
      : "Optional, at most 255 characters. When sent, a retry with the same key and the same body gets the stored response back with the Idempotent-Replayed: true header instead of creating a second hold. The same key with a different body returns 422.",
    schema: { type: "string", maxLength: 255 },
    example: "order-2027-0001",
  });
}

// Documents the Idempotent-Replayed response header on a success response.
export function replayHeader() {
  return {
    "Idempotent-Replayed": {
      description: "Set to true when the response is a replay of a stored response for the same Idempotency-Key",
      schema: { type: "string", example: "true" },
    },
  };
}

export function ApiErrorResponse(
  status: number,
  description: string,
  example?: string | string[],
): MethodDecorator {
  return ApiResponse({
    status,
    description,
    type: ApiErrorDto,
    ...(example === undefined
      ? {}
      : {
          example: {
            statusCode: status,
            error: ERROR_NAMES[status] ?? "Error",
            message: example,
            requestId: "3f0c6a52-8d1e-4b7a-9c55-1e2d3f4a5b6c",
          },
        }),
  });
}

const ERROR_NAMES: Record<number, string> = {
  400: "Bad Request",
  404: "Not Found",
  409: "Conflict",
  422: "Unprocessable Entity",
  503: "Service Unavailable",
};

// 400 for a malformed id, a query, or a body that fails validation.
export function ApiValidationError(description = "Invalid input"): MethodDecorator {
  return applyDecorators(
    ApiErrorResponse(400, description, ["startDate must be a date in YYYY-MM-DD format"]),
  );
}

// Errors shared by the routes that take an Idempotency-Key.
export function ApiIdempotencyErrors(required: boolean): MethodDecorator {
  return applyDecorators(
    ApiErrorResponse(
      400,
      required
        ? "Invalid input, or the Idempotency-Key header is missing, blank, or longer than 255 characters"
        : "Invalid input, or the Idempotency-Key header is blank or longer than 255 characters",
      required ? "The Idempotency-Key header is required" : "The Idempotency-Key must be at most 255 characters",
    ),
    ApiErrorResponse(
      422,
      "The Idempotency-Key was already used with a different request",
      "This Idempotency-Key was already used with a different request",
    ),
  );
}
