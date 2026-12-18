import { INestApplication, ValidationPipe } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { HttpExceptionFilter } from "./common/filters/http-exception.filter";

export const DOCS_PATH = "docs";

// Shared by main.ts and the tests so both run with the same global setup.
export function setupApp(app: INestApplication): void {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
      // Report each property once, with its first failing rule.
      stopAtFirstError: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  setupDocs(app);
}

function setupDocs(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle("Allotment API")
    .setDescription(
      "Idempotent booking and allotment API with TTL holds, atomic multi-date reservations, and concurrency-safe capacity checks. " +
        "Every error response has the shape { statusCode, error, message, requestId }.",
    )
    .setVersion("0.1.0")
    .addTag("health", "Process and dependency health")
    .addTag("venues", "Venues, units, availability, and reservation lists")
    .addTag("holds", "Holds, confirmation, release, cancellation, and reservation reads")
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup(DOCS_PATH, app, document, {
    jsonDocumentUrl: `${DOCS_PATH}-json`,
    customSiteTitle: "Allotment API docs",
  });
}
