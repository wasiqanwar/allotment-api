import { ApiProperty } from "@nestjs/swagger";

// The body every error response has, produced by HttpExceptionFilter.
export class ApiErrorDto {
  @ApiProperty({ example: 400, description: "Same as the HTTP status code" })
  statusCode!: number;

  @ApiProperty({ example: "Bad Request", description: "Short name of the status" })
  error!: string;

  @ApiProperty({
    description: "One message, or a list of validation messages",
    oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
    example: ["startDate must be a date in YYYY-MM-DD format"],
  })
  message!: string | string[];

  @ApiProperty({
    format: "uuid",
    example: "3f0c6a52-8d1e-4b7a-9c55-1e2d3f4a5b6c",
    description: "Request id, also returned in the x-request-id response header",
  })
  requestId!: string;
}
