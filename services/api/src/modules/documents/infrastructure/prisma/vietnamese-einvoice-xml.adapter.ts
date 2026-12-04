import { Injectable } from "@nestjs/common";
import { VIETNAMESE_EINVOICE_XML_PREFIX } from "@corely/domain";
import type { TransactionContext } from "@corely/kernel";
import {
  VietnameseEInvoiceXmlPort,
  type StagedVietnameseEInvoiceXml,
  type VietnameseEInvoiceXmlScope,
} from "../../application/ports/vietnamese-einvoice-xml.port";
import { PrivateEmailOriginalsAdapter } from "./private-email-originals.adapter";

@Injectable()
export class VietnameseEInvoiceXmlAdapter extends VietnameseEInvoiceXmlPort {
  constructor(private readonly originals: PrivateEmailOriginalsAdapter) {
    super();
  }

  stage(owner: VietnameseEInvoiceXmlScope, bytes: Buffer) {
    return this.originals.stage(
      { ...owner, id: owner.invoiceId },
      { filename: `${owner.invoiceId}.xml`, contentType: "application/xml", bytes },
      "vn-einvoice-originals"
    );
  }

  register(
    owner: VietnameseEInvoiceXmlScope,
    artifact: StagedVietnameseEInvoiceXml,
    tx: TransactionContext
  ) {
    return this.originals.register(
      { ...owner, id: owner.invoiceId },
      artifact,
      tx,
      `${VIETNAMESE_EINVOICE_XML_PREFIX}${owner.workspaceId}-${owner.invoiceId}`
    );
  }

  read(owner: VietnameseEInvoiceXmlScope) {
    return this.originals.read(
      { ...owner, id: owner.invoiceId },
      `${VIETNAMESE_EINVOICE_XML_PREFIX}${owner.workspaceId}-${owner.invoiceId}`
    );
  }
}
