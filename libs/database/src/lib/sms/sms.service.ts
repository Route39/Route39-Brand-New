import { Injectable } from '@nestjs/common';
import { Twilio } from 'twilio';
import { SharedConfigurationService } from '../config/shared-configuration.service';
import { SMSProviderService } from './sms-provider.service';
import { SMSProviderType } from '../entities/enums/sms-provider-type.enum';
import { BroadnetService } from './providers/broadnet.service';
import { TwilioService } from './providers/twilio.service';
import { PlivoService } from './providers/plivo.service';
import { VonageService } from './providers/vonage.service';
import { ForbiddenError } from '@nestjs/apollo';
import { PahappaService } from './providers/pahappa.service';
import { VentisService } from './providers/ventis.service';
import { ClickSMSService } from './providers/clicksms.service';
import { BulkSMSPlansService } from './providers/bulksmsplans.service';

@Injectable()
export class SMSService {
  constructor(
    private smsProviderService: SMSProviderService,
    private sharedConfigService: SharedConfigurationService,
    private twilioService: TwilioService,
    private broadnetService: BroadnetService,
    private plivoService: PlivoService,
    private vonageService: VonageService,
    private pahappaService: PahappaService,
    private ventisService: VentisService,
    private clickSMSService: ClickSMSService,
    private bulkSMSPlansService: BulkSMSPlansService,
  ) {}

  async sendSMS(phoneNumber: string, message: string): Promise<void> {
    const provider = await this.smsProviderService.getDefaultProvider();

    switch (provider?.type) {
      case SMSProviderType.Twilio:
        await this.twilioService.sendOTP({
          providerEntity: provider,
          phoneNumber,
          message,
        });
        break;

      case SMSProviderType.BroadNet:
        await this.broadnetService.sendOTP({
          providerEntity: provider,
          phoneNumber,
          message,
        });
        break;

      case SMSProviderType.Vonage:
        await this.vonageService.sendOTP({
          providerEntity: provider,
          phoneNumber,
          message,
        });
        break;

      case SMSProviderType.Plivo:
        await this.plivoService.sendOTP({
          providerEntity: provider,
          phoneNumber,
          message,
        });
        break;

      case SMSProviderType.Pahappa:
        await this.pahappaService.sendOTP({
          providerEntity: provider,
          phoneNumber,
          message,
        });
        break;

      case SMSProviderType.VentisSMS:
        await this.ventisService.sendOTP({
          providerEntity: provider,
          phoneNumber,
          message,
        });
        break;

      case SMSProviderType.ClickSMSNet:
        await this.clickSMSService.sendOTP({
          providerEntity: provider,
          phoneNumber,
          message,
        });
        break;
      case SMSProviderType.BulkSMSPlans:
        await this.bulkSMSPlansService.sendOTP({
          providerEntity: provider,
          phoneNumber,
          message,
        });
        break;

      case SMSProviderType.Firebase:
        // Firebase doesn't actually send SMS, just return
        break;

      default:
        throw new ForbiddenError('The SMS provider is not supported');
    }
  }

  async sendVerificationCodeSms(phoneNumber: string): Promise<string> {
    const random6Digit = Math.floor(100000 + Math.random() * 900000).toString();
    const cleanNumber = phoneNumber.replace(/\+/g, '');

    try {
      const https = require('https');
      const postData = JSON.stringify({
        api_id: process.env.SMS_API_ID || 'APIuep8QlcP149188',
        api_password: process.env.SMS_API_PASSWORD || 'y6IzcYhq',
        sms_type: 'OTP',
        sms_encoding: 1,
        sender: process.env.SMS_SENDER_ID || 'ROUTEX',
        number: cleanNumber,
        message: `Your Route39 app verification OTP is ${random6Digit}. Keep it confidential for your security.`,
        template_id: process.env.SMS_TEMPLATE_ID_OTP || '189966'
      });
      
      const options = {
        hostname: 'www.bulksmsplans.com',
        path: '/api/send_sms',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData)
        }
      };

      await new Promise((resolve, reject) => {
        const req = https.request(options, (res: any) => {
          let data = '';
          res.on('data', (chunk: any) => data += chunk);
          res.on('end', () => {
            console.log(`BulkSMSPlans response for ${phoneNumber} (status ${res.statusCode}): ${data}`);

            let parsed: any = null;
            try {
              parsed = JSON.parse(data);
            } catch (parseErr) {
              console.error(`BulkSMSPlans returned non-JSON response for ${phoneNumber}: ${data}`);
            }

            const isFailure =
              res.statusCode >= 400 ||
              (parsed &&
                (parsed.status === 'error' ||
                  parsed.status === false ||
                  parsed.error != null ||
                  /error|fail|invalid|insufficient|reject/i.test(
                    typeof parsed === 'string' ? parsed : JSON.stringify(parsed),
                  )));

            if (isFailure) {
              reject(new Error(`BulkSMSPlans failed to send SMS to ${phoneNumber}: ${data}`));
              return;
            }

            resolve(data);
          });
        });
        req.on('error', (e: any) => reject(e));
        req.write(postData);
        req.end();
      });
    } catch (e) {
      console.error('Failed to send SMS via BulkSMSPlans:', e);
    throw e;
    }

    return random6Digit;
  }

  // Pickup OTP for rides. Sent the same way as the login OTP (direct BulkSMSPlans
  // call with sender + DLT template). Set SMS_TEMPLATE_ID_PICKUP_OTP once the
  // pickup template is approved; until then it falls back to the approved
  // verification template so the SMS still goes out.
  async sendPickupOtpSms(phoneNumber: string, otp: string): Promise<void> {
    const cleanNumber = phoneNumber.replace(/\+/g, '');
    const pickupTemplateId = process.env.SMS_TEMPLATE_ID_PICKUP_OTP;
    const templateId =
      pickupTemplateId || process.env.SMS_TEMPLATE_ID_OTP || '189966';
    const message = pickupTemplateId
      ? `Your Route39 ride pickup OTP is ${otp}. Share this with your driver only.`
      : `Your Route39 app verification OTP is ${otp}. Keep it confidential for your security.`;

    const https = require('https');
    const postData = JSON.stringify({
      api_id: process.env.SMS_API_ID || 'APIuep8QlcP149188',
      api_password: process.env.SMS_API_PASSWORD || 'y6IzcYhq',
      sms_type: 'OTP',
      sms_encoding: 1,
      sender: process.env.SMS_SENDER_ID || 'ROUTEX',
      number: cleanNumber,
      message,
      template_id: templateId,
    });

    const options = {
      hostname: 'www.bulksmsplans.com',
      path: '/api/send_sms',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
      },
    };

    await new Promise((resolve, reject) => {
      const req = https.request(options, (res: any) => {
        let data = '';
        res.on('data', (chunk: any) => (data += chunk));
        res.on('end', () => {
          console.log(
            `BulkSMSPlans pickup OTP response for ${phoneNumber} (status ${res.statusCode}): ${data}`,
          );
          if (res.statusCode >= 400 || /error|fail|invalid|insufficient|reject/i.test(data)) {
            reject(new Error(`Pickup OTP SMS failed for ${phoneNumber}: ${data}`));
            return;
          }
          resolve(data);
        });
      });
      req.on('error', (e: any) => reject(e));
      req.write(postData);
      req.end();
    });
  }

  async sendAnnouncement(phoneNumber: string, message: string): Promise<void> {
    await this.sendSMS(phoneNumber, message);
  }

  async sendVerificationCodeWhatsapp(phoneNumber: string): Promise<string> {
    const config = await this.sharedConfigService.getConfiguration();
    if (
      config?.twilioAccountSid == null ||
      config?.twilioAuthToken == null ||
      config?.twilioFromNumber == null ||
      config.twilioVerificationCodeSMSTemplate == null
    )
      throw new Error('twilio config not found');
    const client = new Twilio(
      config.twilioAccountSid!,
      config.twilioAuthToken!,
    );
    const random6Digit = Math.floor(100000 + Math.random() * 900000).toString();
    await client.messages.create({
      body: config.twilioVerificationCodeSMSTemplate.replace(
        '{code}',
        random6Digit,
      ),
      from: config.twilioFromNumber!,
      to: `whatsapp:+${phoneNumber}`,
    });
    return random6Digit;
  }
}
