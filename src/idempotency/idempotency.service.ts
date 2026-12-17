import { createHash } from "crypto";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";

export const IDEMPOTENCY_HEADER = "idempotency-key";
export const REPLAY_HEADER = "Idempotent-Replayed";
const MAX_KEY_LENGTH = 255;

export interface IdempotentRequest {
  // The operation, for example `holds.confirm`. Keys are unique per scope.
  scope: string;
  key: string | undefined;
  method: string;
  path: string;
  body: unknown;
}

export interface IdempotentResult {
  status: number;
  body: unknown;
  replayed: boolean;
}

interface StoredKey {
  request_hash: string;
  status: "in_progress" | "completed";
  response_status: number | null;
  response_body: unknown;
}

@Injectable()
export class IdempotencyService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  // Runs `handler` at most once per (scope, key). A repeat of the same request gets
  // the stored response back, including a stored 4xx answer (status 400 or above). The same key with a different request is rejected.
  async execute(
    request: IdempotentRequest,
    handler: () => Promise<{ status: number; body: unknown; reservationId?: string }>,
  ): Promise<IdempotentResult> {
    const key = request.key?.trim();
    if (!key) {
      throw new BadRequestException("The Idempotency-Key header is required");
    }
    if (key.length > MAX_KEY_LENGTH) {
      throw new BadRequestException(`The Idempotency-Key must be at most ${MAX_KEY_LENGTH} characters`);
    }
    const hash = hashRequest(request);
    const ttlHours = this.config.get<number>("IDEMPOTENCY_TTL_HOURS") ?? 24;

    // An expired key is as good as no key. Dropping it lets the key be used again.
    await this.dataSource.query(
      "DELETE FROM idempotency_keys WHERE scope = $1 AND key = $2 AND expires_at <= now()",
      [request.scope, key],
    );
    const inserted = await this.dataSource.query<{ id: string }[]>(
      `INSERT INTO idempotency_keys (scope, key, request_hash, status, expires_at)
       VALUES ($1, $2, $3, 'in_progress', now() + make_interval(hours => $4))
       ON CONFLICT (scope, key) DO NOTHING
       RETURNING id`,
      [request.scope, key, hash, ttlHours],
    );
    if (inserted.length === 0) {
      return this.replay(request.scope, key, hash);
    }
    const rowId = inserted[0].id;

    try {
      const result = await handler();
      await this.complete(rowId, result.status, result.body, result.reservationId);
      return { status: result.status, body: result.body, replayed: false };
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) {
        // A rejected request is a stable answer too, so a retry gets the same one.
        await this.complete(rowId, error.getStatus(), error.getResponse());
      } else {
        // An unexpected failure may succeed on retry, so free the key.
        await this.dataSource.query("DELETE FROM idempotency_keys WHERE id = $1", [rowId]);
      }
      throw error;
    }
  }

  // Deletes every stored key that is past its expires_at and returns how many went.
  // Called by the sweeper. A key that is still in progress is only removed once it
  // has expired too, so a slow request is never cut short.
  async deleteExpired(): Promise<number> {
    const deleted = await this.dataSource.query<{ id: string }[]>(
      "DELETE FROM idempotency_keys WHERE expires_at <= now() RETURNING id",
    );
    return deleted.length;
  }

  private async replay(scope: string, key: string, hash: string): Promise<IdempotentResult> {
    const [stored] = await this.dataSource.query<StoredKey[]>(
      `SELECT request_hash, status, response_status, response_body
         FROM idempotency_keys WHERE scope = $1 AND key = $2`,
      [scope, key],
    );
    if (!stored) {
      // The other request failed and freed the key between our insert and our read.
      throw new ConflictException("The Idempotency-Key was just released, retry the request");
    }
    if (stored.request_hash !== hash) {
      throw new UnprocessableEntityException(
        "This Idempotency-Key was already used with a different request",
      );
    }
    if (stored.status === "in_progress" || stored.response_status === null) {
      throw new ConflictException("A request with this Idempotency-Key is still in progress");
    }
    return { status: stored.response_status, body: stored.response_body, replayed: true };
  }

  private async complete(
    id: string,
    status: number,
    body: unknown,
    reservationId?: string,
  ): Promise<void> {
    await this.dataSource.query(
      `UPDATE idempotency_keys
          SET status = 'completed', response_status = $2, response_body = $3, reservation_id = $4
        WHERE id = $1`,
      [id, status, JSON.stringify(body), reservationId ?? null],
    );
  }
}

// sha256 of the method, the path, and the body with keys sorted, so key order in
// the JSON never changes the hash.
export function hashRequest(request: Pick<IdempotentRequest, "method" | "path" | "body">): string {
  const payload = `${request.method.toUpperCase()}\n${request.path}\n${canonicalJson(request.body ?? {})}`;
  return createHash("sha256").update(payload).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, item]) => `${JSON.stringify(name)}:${canonicalJson(item)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}
