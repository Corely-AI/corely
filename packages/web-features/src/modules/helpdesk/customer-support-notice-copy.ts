import { resolveCorelyLocale } from "@corely/contracts";
import copy from "./locales/customer-support-notice-copy.json";

const catalogs: Partial<Record<string, typeof copy.en>> = copy;
export const supportNoticeCopy = (locale: string) =>
  catalogs[resolveCorelyLocale(locale)] ?? copy.en;
