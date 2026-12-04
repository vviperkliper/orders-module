import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  opsListQuerySchema,
  opsOverviewSchema,
  type OpsListQuery,
  type OpsOverviewDto,
} from '@fena/shared';
import { z } from 'zod';
import { openApi } from '../../common/openapi.js';
import { OperationsService } from './operations.service.js';

const idSchema = z.uuid();

@ApiTags('operations')
@Controller('ops')
export class OperationsController {
  constructor(private readonly ops: OperationsService) {}

  @Get()
  @ApiOperation({ summary: 'Emails, refunds and outbox backlog (back-office view)' })
  @ApiOkResponse({ schema: openApi(opsOverviewSchema) })
  overview(@Query({ schema: opsListQuerySchema }) query: OpsListQuery): Promise<OpsOverviewDto> {
    return this.ops.overview(query);
  }

  @Post('notifications/:id/retry')
  @HttpCode(202)
  @ApiOperation({ summary: 'Re-send an email that failed permanently' })
  async retryNotification(@Param('id', { schema: idSchema }) id: string) {
    await this.ops.retryNotification(id);
    return { status: 'queued' };
  }

  @Post('refunds/:id/retry')
  @HttpCode(202)
  @ApiOperation({ summary: 'Retry a refund whose automatic retries were exhausted' })
  async retryRefund(@Param('id', { schema: idSchema }) id: string) {
    await this.ops.retryRefund(id);
    return { status: 'queued' };
  }
}
