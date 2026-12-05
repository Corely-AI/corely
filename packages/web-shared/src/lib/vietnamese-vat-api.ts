import type { VietnameseVatProfile, VietnameseVatProfileSetupInput } from "@corely/contracts";
import { apiClient } from "./api-client";

const profilePath = "/tax/vietnam-vat/profile";

export async function getVietnameseVatSetup(signal?: AbortSignal) {
  const { profile } = await apiClient.request<{ profile: VietnameseVatProfile | null }>(
    profilePath,
    { method: "GET" },
    { signal }
  );
  return profile;
}

export async function approveVietnameseVatProfile(input: VietnameseVatProfileSetupInput) {
  const { profile } = await apiClient.post<{ profile: VietnameseVatProfile }>(profilePath, input, {
    idempotencyKey: apiClient.generateIdempotencyKey(),
  });
  return profile;
}
