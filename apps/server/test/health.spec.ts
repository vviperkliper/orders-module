import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { HealthController } from '../src/health/health.controller.js';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service.js';
import { RedisHealth } from '../src/infrastructure/queue/redis.health.js';

describe('Health endpoints', () => {
  let app: INestApplication;
  const prisma = { ping: vi.fn<() => Promise<void>>() };
  const redis = { ping: vi.fn<() => Promise<void>>() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: RedisHealth, useValue: redis },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    prisma.ping.mockReset().mockResolvedValue();
    redis.ping.mockReset().mockResolvedValue();
  });

  it('GET /health reports liveness without touching dependencies', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok' });
    expect(prisma.ping).not.toHaveBeenCalled();
  });

  it('GET /health/ready is 200 when database and Redis answer', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);
    expect(res.body).toEqual({ status: 'ok', checks: { database: 'up', redis: 'up' } });
  });

  it('GET /health/ready is 503 when the database is down', async () => {
    prisma.ping.mockRejectedValue(new Error('connection refused'));
    const res = await request(app.getHttpServer()).get('/health/ready').expect(503);
    expect(res.body).toMatchObject({
      code: 'not_ready',
      details: { checks: { database: 'down', redis: 'up' } },
    });
  });

  it('GET /health/ready is 503 when Redis hangs (check is time-boxed)', async () => {
    redis.ping.mockReturnValue(new Promise(() => {}));
    const res = await request(app.getHttpServer()).get('/health/ready').expect(503);
    expect(res.body).toMatchObject({
      code: 'not_ready',
      details: { checks: { database: 'up', redis: 'down' } },
    });
  });
});
