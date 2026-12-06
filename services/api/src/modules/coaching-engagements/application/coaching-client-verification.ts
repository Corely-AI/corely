import { createHash, randomBytes } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import { PrismaExtKvAdapter } from "@corely/data";
import {
  CLOCK_PORT_TOKEN,
  EMAIL_SENDER_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  isErr,
  type ClockPort,
  type EmailSenderPort,
  type TransactionalIdempotencyPort,
} from "@corely/kernel";
import { PartyApplication, VerifiedCustomerLookup } from "../../party/public";
import { z } from "zod";

type ClientScope = { tenantId: string; workspaceId: string };
const challengeSchema = z.object({
  serviceOfferingId: z.string(),
  email: z.string().email(),
  name: z.string().min(1),
  expiresAt: z.number(),
});
const bindingSchema = z.object({ partyId: z.string().min(1) });
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

@Injectable()
export class CoachingClientVerification {
  constructor(
    private readonly storage: PrismaExtKvAdapter,
    private readonly parties: PartyApplication,
    private readonly customers: VerifiedCustomerLookup,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(EMAIL_SENDER_PORT) private readonly emailSender: EmailSenderPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT)
    private readonly commands: TransactionalIdempotencyPort
  ) {}

  async request(
    scope: ClientScope,
    serviceOfferingId: string,
    name: string,
    email: string,
    url: URL
  ) {
    const address = email.toLowerCase();
    const rate = this.key(scope, "verification-rate", digest(address).slice(0, 5));
    if (!(await this.storage.claimFixedWindow(rate, 4, 30 * 60_000))) {
      throw new HttpException(
        "Please wait before requesting another verification link",
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    const token = randomBytes(32).toString("hex");
    await this.storage.set({
      ...this.key(scope, "verification", digest(token)),
      value: {
        serviceOfferingId,
        email: address,
        name,
        expiresAt: this.clock.now().getTime() + 30 * 60_000,
      },
    });
    url.hash = token;
    await this.emailSender.sendEmail({
      tenantId: scope.tenantId,
      to: [address],
      subject: url.searchParams.has("receipt")
        ? "View your coaching booking"
        : "Verify your coaching booking email",
      text:
        (url.searchParams.has("receipt")
          ? "Open this link to check your coaching booking status."
          : "Open this link to continue booking your coaching session.") +
        " It expires in 30 minutes.\n\n" +
        url,
      idempotencyKey: "coaching-verification:" + digest(token),
    });
  }

  async verify(scope: ClientScope, serviceOfferingId: string, token: string) {
    const entry = await this.storage.get(this.key(scope, "verification", digest(token)));
    const challenge = entry ? challengeSchema.parse(entry.value) : null;
    if (
      !challenge ||
      challenge.expiresAt <= this.clock.now().getTime() ||
      challenge.serviceOfferingId !== serviceOfferingId
    ) {
      throw new ForbiddenException("The verification link is invalid or expired");
    }
    const key = this.key(scope, "verified-client", digest(challenge.email));
    const identity = await this.commands.runTransactional(
      JSON.stringify(["coaching.verified-client", scope.tenantId, scope.workspaceId, key.key]),
      async (tx) => {
        const existing = await this.storage.get(key, tx);
        if (existing) {
          return bindingSchema.parse(existing.value);
        }
        const matches = await this.customers.findExactMatches(scope.tenantId, challenge.email, tx);
        if (matches.length > 1) {
          throw new ConflictException(
            "The email is associated with more than one customer. Contact your coach to resolve the account."
          );
        }
        if (matches[0]) {
          const binding = { partyId: matches[0].id };
          await this.storage.set({ ...key, value: binding }, tx);
          return binding;
        }
        const customer = await this.parties.createCustomer.execute(
          { displayName: challenge.name, email: challenge.email },
          { ...scope, transaction: tx }
        );
        if (isErr(customer)) {
          throw customer.error;
        }
        const binding = { partyId: customer.value.customer.id };
        await this.storage.set({ ...key, value: binding }, tx);
        return binding;
      }
    );
    return { ...identity, name: challenge.name, email: challenge.email };
  }

  private key(scope: ClientScope, kind: string, key: string) {
    return {
      tenantId: scope.tenantId,
      moduleId: "coaching-engagements",
      scope: "workspace:" + scope.workspaceId + ":" + kind,
      key,
    };
  }
}
