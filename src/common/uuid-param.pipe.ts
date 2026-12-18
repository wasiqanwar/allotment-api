import { BadRequestException, ParseUUIDPipe } from "@nestjs/common";

// Same check as ParseUUIDPipe, but the 400 message names the parameter,
// for example "venueId must be a UUID".
export function uuidParamPipe(name: string): ParseUUIDPipe {
  return new ParseUUIDPipe({
    exceptionFactory: () => new BadRequestException(`${name} must be a UUID`),
  });
}
