import {
  BadRequestException,
  Body,
  Controller,
  Header,
  Post,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  SubmitSupplierInvoiceSchema,
  SupplierInvoiceAccessSchema,
  SUPPLIER_INVOICE_MAX_ORIGINAL_BYTES,
} from "@corely/contracts";
import { SupplierInvoiceRequests } from "../../application/supplier-invoice-requests";

@Controller("public/supplier-invoice-requests")
export class PublicSupplierInvoiceRequestController {
  constructor(private readonly requests: SupplierInvoiceRequests) {}

  @Post("review")
  @Header("Cache-Control", "private, no-store")
  @Header("Referrer-Policy", "no-referrer")
  review(@Body() body: unknown) {
    const input = SupplierInvoiceAccessSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException("This invoice request link is invalid.");
    }
    return this.requests.review(input.data.token);
  }

  @Post("submit")
  @Header("Cache-Control", "private, no-store")
  @Header("Referrer-Policy", "no-referrer")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: {
        // The multipart parser rejects a file when it reaches the limit.
        fileSize: SUPPLIER_INVOICE_MAX_ORIGINAL_BYTES + 1,
        files: 1,
        fields: 1,
        fieldSize: 256 * 1024,
      },
    })
  )
  submit(
    @Body() body: unknown,
    @UploadedFile() file?: { originalname: string; mimetype: string; buffer: Buffer }
  ) {
    let payload: unknown = body;
    if (body && typeof body === "object" && "invoice" in body && typeof body.invoice === "string") {
      try {
        payload = JSON.parse(body.invoice);
      } catch {
        throw new BadRequestException("The invoice submission could not be read.");
      }
    }
    const input = SubmitSupplierInvoiceSchema.safeParse(payload);
    if (!input.success) {
      throw input.error;
    }
    return this.requests.submit(
      input.data,
      file && {
        filename: file.originalname,
        contentType: file.mimetype,
        bytes: file.buffer,
      }
    );
  }
}
