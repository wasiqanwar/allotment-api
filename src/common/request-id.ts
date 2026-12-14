import { Request } from "express";

export const REQUEST_ID_HEADER = "x-request-id";

export type RequestWithId = Request & { id?: string };

// Accepts an incoming x-request-id only if it is short and printable, so a
// client cannot inject arbitrary text into the logs.
export function resolveRequestId(header: unknown): string | undefined {
  if (typeof header !== "string") {
    return undefined;
  }
  const value = header.trim();
  return /^[A-Za-z0-9._-]{1,128}$/.test(value) ? value : undefined;
}
