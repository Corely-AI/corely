import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { WorkspaceAddress } from "@corely/contracts";
import { InvoiceSellerPreview } from "./invoice-seller-preview";

const state = vi.hoisted(() => ({
  workspace: undefined as { legalName?: string; address?: Partial<WorkspaceAddress> } | undefined,
}));

vi.mock("../invoice-runtime", () => ({
  useInvoiceWorkspace: () => ({ activeWorkspace: state.workspace }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }),
}));

it("renders only the selected workspace’s seller, including after switching to a blank profile", () => {
  state.workspace = {
    legalName: "Fixture Seller A",
    address: { line1: "Example Street 1", city: "Berlin", postalCode: "10115", countryCode: "DE" },
  };
  const { rerender } = render(<InvoiceSellerPreview />);
  expect(screen.getByText("Fixture Seller A")).toBeInTheDocument();
  expect(screen.getByText(/Example Street 1/)).toBeInTheDocument();

  state.workspace = {
    legalName: "Fixture Seller B",
    address: { line1: "Second Street 2", city: "Munich", postalCode: "80331", countryCode: "DE" },
  };
  rerender(<InvoiceSellerPreview />);
  expect(screen.getByText("Fixture Seller B")).toBeInTheDocument();
  expect(screen.queryByText(/Example Street 1/)).not.toBeInTheDocument();

  state.workspace = {};
  rerender(<InvoiceSellerPreview />);
  expect(screen.getByText(/Complete the seller name and address/)).toBeInTheDocument();
  expect(screen.queryByText("Fixture Seller B")).not.toBeInTheDocument();

  state.workspace = {
    legalName: "Legacy seller",
    address: { city: "Berlin", countryCode: "DE" },
  };
  rerender(<InvoiceSellerPreview />);
  expect(screen.getByText("Legacy seller")).toBeInTheDocument();
  expect(screen.getByText(/Complete the seller name and address/)).toBeInTheDocument();
});
