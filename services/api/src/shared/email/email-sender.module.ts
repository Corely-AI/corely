import { Module } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import { ResendEmailSenderAdapter } from "@corely/email";

@Module({
  providers: [
    {
      provide: EMAIL_SENDER_PORT,
      useFactory: (env: EnvService): EmailSenderPort => {
        const provider = env.EMAIL_PROVIDER;
        if (provider !== "resend") {
          throw new Error(`Unsupported email provider: ${provider}`);
        }
        if (!env.RESEND_API_KEY) {
          return {
            async sendEmail() {
              throw new Error("RESEND_API_KEY is required to send email");
            },
          };
        }
        return new ResendEmailSenderAdapter({
          apiKey: env.RESEND_API_KEY,
          fromAddress: env.RESEND_FROM,
          replyTo: env.RESEND_REPLY_TO,
        });
      },
      inject: [EnvService],
    },
  ],
  exports: [EMAIL_SENDER_PORT],
})
export class EmailSenderModule {}
