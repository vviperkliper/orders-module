import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { createValidationPipe } from './common/validation.js';

/**
 * HTTP wiring shared by main-api.ts and the integration tests, so tests exercise
 * exactly the production pipeline (prefix, validation, error mapping).
 */
export function configureHttpApp(app: INestApplication, options: { swagger?: boolean } = {}) {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new HttpExceptionFilter());

  if (options.swagger) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Fena Orders API')
        .setDescription('Orders module: catalogue, quotes, orders, payments and refunds')
        .setVersion('1.0')
        .build(),
    );
    SwaggerModule.setup('api/docs', app, document);
  }
}
