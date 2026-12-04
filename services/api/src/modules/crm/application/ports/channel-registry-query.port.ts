export type ChannelRegistryRow = {
  key: string;
  displayName: string;
  category: "EMAIL" | "MESSAGING" | "SOCIAL" | "INTERNAL";
  capabilities: unknown;
  defaultProviderKey: string | null;
  enabled: boolean;
};

export const CHANNEL_REGISTRY_QUERY = Symbol("CHANNEL_REGISTRY_QUERY");

export interface ChannelRegistryQuery {
  listEnabled(): Promise<ChannelRegistryRow[]>;
}
