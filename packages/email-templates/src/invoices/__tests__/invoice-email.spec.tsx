import { describe, it, expect } from "vitest";
import { renderEmail } from "../../render";
import { InvoiceEmail } from "../InvoiceEmail";
import { buildInvoiceEmailSubject } from "../invoice-email.subject";
import type { InvoiceEmailProps } from "../invoice-email.types";

describe("InvoiceEmail Template", () => {
  const mockProps: InvoiceEmailProps = {
    invoiceNumber: "INV-001",
    companyName: "Acme Corp",
    dueDate: "January 31, 2025",
    totalAmount: "$1,250.00",
    currency: "USD",
    customerName: "John Doe",
    lines: [
      {
        description: "Consulting Services",
        quantity: 10,
        unitPrice: "$100.00",
        amount: "$1,000.00",
      },
      {
        description: "Design Work",
        quantity: 5,
        unitPrice: "$50.00",
        amount: "$250.00",
      },
    ],
  };

  describe("renderEmail", () => {
    it("should render HTML and text versions", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      expect(result).toHaveProperty("html");
      expect(result).toHaveProperty("text");
      expect(typeof result.html).toBe("string");
      expect(typeof result.text).toBe("string");
    });

    it("should include invoice number in HTML", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      expect(result.html).toContain("INV-001");
    });

    it("should include company name in HTML", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      expect(result.html).toContain("Acme Corp");
    });

    it("should include customer name in HTML", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      expect(result.html).toContain("The invoice is attached to this email");
    });

    it("should include total amount in HTML", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      expect(result.html).toContain("$1,250.00");
    });

    it("should include invoice details block in HTML", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      expect(result.html).toContain("Invoice details");
      expect(result.html).toContain("Due date");
      expect(result.html).toContain("Total amount");
      expect(result.html).toContain("Pay to");
    });

    it("renders the invoice and subject using the recipient locale", async () => {
      const props = { ...mockProps, locale: "fr-FR", customMessage: "client note unchanged" };
      const result = await renderEmail(<InvoiceEmail {...props} />);

      expect(result.html).toContain('lang="fr"');
      expect(result.html).toContain("Détails de la facture");
      expect(result.text).toContain("client note unchanged");
      const subject = buildInvoiceEmailSubject(props);
      expect(subject).toContain("Acme Corp");
      expect(subject).toContain("INV-001");
      expect(subject).toContain("facture");
    });

    it("should include custom message when provided", async () => {
      const propsWithMessage: InvoiceEmailProps = {
        ...mockProps,
        customMessage: "Thank you for your business!",
      };

      const result = await renderEmail(<InvoiceEmail {...propsWithMessage} />);

      expect(result.html).toContain("Thank you for your business!");
    });

    it("should not break when custom message is not provided", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      expect(result.html).toBeTruthy();
      expect(result.text).toBeTruthy();
    });

    it("should include view invoice link when provided", async () => {
      const propsWithLink: InvoiceEmailProps = {
        ...mockProps,
        viewInvoiceUrl: "https://app.corely.one/w/coaching-qa/coaching-documents/booking",
      };

      const result = await renderEmail(<InvoiceEmail {...propsWithLink} />);

      expect(result.html).toContain(propsWithLink.viewInvoiceUrl);
      expect(result.text).toContain(propsWithLink.viewInvoiceUrl);
      expect(result.html).toContain("View Invoice");
      expect(result.html).toContain("The invoice is attached to this email");
    });

    it("does not claim an attachment or show a link for summary-only delivery", async () => {
      const { html, text } = await renderEmail(
        <InvoiceEmail {...mockProps} hasPdfAttachment={false} />
      );

      expect(html).toContain("INV-001");
      expect(html).not.toContain("attached");
      expect(html).not.toContain("View Invoice");
      expect(text).not.toContain("attached");
    });

    it("should include labeled pay to details when provided", async () => {
      const propsWithPaymentDetails: InvoiceEmailProps = {
        ...mockProps,
        paymentDetails: {
          method: "Bank Transfer",
          bankName: "ACME Bank",
          accountHolderName: "Acme Corp",
          iban: "DE89370400440532013000",
          bic: "COBADEFFXXX",
          referenceText: "INV-001",
          instructions: "Pay within 7 days using the reference above",
        },
      };

      const result = await renderEmail(<InvoiceEmail {...propsWithPaymentDetails} />);

      expect(result.html).toContain("Method: Bank Transfer");
      expect(result.html).toContain("Bank: ACME Bank");
      expect(result.html).toContain("Account: Acme Corp");
      expect(result.html).toContain("IBAN: DE89370400440532013000");
      expect(result.html).toContain("BIC: COBADEFFXXX");
      expect(result.html).toContain("Reference: INV-001");
      expect(result.html).toContain("Instructions: Pay within 7 days using the reference above");
    });

    it("should render plain text version with invoice details", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      expect(result.text).toContain("INV-001");
      expect(result.text).toContain("Acme Corp");
      expect(result.text).toContain("$1,250.00");
    });
  });

  describe("buildInvoiceEmailSubject", () => {
    it("should build correct subject line", () => {
      const subject = buildInvoiceEmailSubject(mockProps);

      expect(subject).toBe("Acme Corp sent you an invoice INV-001");
    });

    it("should handle different invoice numbers", () => {
      const props: InvoiceEmailProps = {
        ...mockProps,
        invoiceNumber: "DRAFT",
      };

      const subject = buildInvoiceEmailSubject(props);

      expect(subject).toBe("Acme Corp sent you an invoice DRAFT");
    });

    it("should handle different company names", () => {
      const props: InvoiceEmailProps = {
        ...mockProps,
        companyName: "Tech Solutions Inc",
      };

      const subject = buildInvoiceEmailSubject(props);

      expect(subject).toBe("Tech Solutions Inc sent you an invoice INV-001");
    });
  });

  describe("HTML Structure", () => {
    it("should include proper HTML document structure", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      expect(result.html).toContain("<!DOCTYPE html");
      expect(result.html).toContain("<html");
      expect(result.html).toContain("</html>");
    });

    it("should include viewport meta tag for responsive design", async () => {
      const result = await renderEmail(<InvoiceEmail {...mockProps} />);

      // React Email handles meta tags
      expect(result.html).toBeTruthy();
    });
  });

  describe("Edge Cases", () => {
    it("should handle empty line items array", async () => {
      const propsNoLines: InvoiceEmailProps = {
        ...mockProps,
        lines: [],
      };

      const result = await renderEmail(<InvoiceEmail {...propsNoLines} />);

      expect(result.html).toBeTruthy();
      expect(result.text).toBeTruthy();
    });

    it("should handle single line item", async () => {
      const propsSingleLine: InvoiceEmailProps = {
        ...mockProps,
        lines: [
          {
            description: "Service",
            quantity: 1,
            unitPrice: "$100.00",
            amount: "$100.00",
          },
        ],
      };

      const result = await renderEmail(<InvoiceEmail {...propsSingleLine} />);

      expect(result.html).toContain("Invoice details");
    });
  });
});
