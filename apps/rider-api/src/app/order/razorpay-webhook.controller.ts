import { BadRequestException, Controller, Headers, HttpCode, Logger, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import * as crypto from 'crypto';
import { RiderOrderService } from './order.service';

@Controller('razorpay')
export class RazorpayWebhookController {
  private readonly logger = new Logger(RazorpayWebhookController.name);
  constructor(private readonly orderService: RiderOrderService) {}

  @Post('webhook')
  @HttpCode(200)
  async handle(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('x-razorpay-signature') signature: string,
  ) {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || !signature || !req.rawBody) {
      throw new BadRequestException('WEBHOOK_NOT_CONFIGURED');
    }
    const expected = Buffer.from(crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex'));
    const received = Buffer.from(signature);
    if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
      this.logger.warn('[RAZORPAY-WEBHOOK] invalid signature');
      throw new BadRequestException('INVALID_SIGNATURE');
    }
    const event = (req.body as any)?.event;
    const entity = (req.body as any)?.payload?.payment?.entity;
    if ((event === 'payment.captured' || event === 'order.paid') && entity?.order_id && entity?.id) {
      await this.orderService.handleRazorpayWebhook(entity.order_id, entity.id);
    }
    return { ok: true };
  }
}
