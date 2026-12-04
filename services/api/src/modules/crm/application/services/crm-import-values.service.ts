import { ValidationError } from "@corely/kernel";
import { Inject, Injectable } from "@nestjs/common";
import type { CrmImportDestination, CrmImportMapping, CrmImportRow } from "@corely/contracts";
import { validateAndNormalizeCustomValues } from "@corely/domain";
import { CustomizationService } from "../../../customization/public";
import {
  CUSTOM_FIELDS_READ_PORT,
  type CustomFieldsReadPort,
} from "../../../platform-custom-attributes";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { importCalendarDate, importDecimalCents } from "../../domain/crm-import-conversions";
type Values = CrmImportRow["values"];
@Injectable()
export class CrmImportValuesService {
  constructor(
    private readonly customization: CustomizationService,
    @Inject(CUSTOM_FIELDS_READ_PORT) private readonly custom: CustomFieldsReadPort
  ) {}
  parse(
    destination: CrmImportDestination,
    mapping: CrmImportMapping,
    raw: string[],
    columnCount: number
  ) {
    const values: Values = {};
    const errors: CrmImportRow["errors"] = [];
    if (raw.length !== columnCount) {
      errors.push({ field: "record", message: "Column count does not match the headers" });
    }
    for (const [field, index] of Object.entries(mapping.fields)) {
      const text = (raw[index] ?? "").trim();
      try {
        if (field === "amount") {
          if (text) {
            values.amountCents = importDecimalCents(
              text,
              mapping.decimalFormat,
              destination === "DEALS" ? 2_147_483_647 : undefined
            );
          }
          continue;
        }
        if (field === "probability") {
          if (text) {
            if (!/^[0-9]+$/.test(text) || Number(text) > 100) {
              throw new Error("Use an integer from 0 to 100");
            }
            values.probability = Number(text);
          }
          continue;
        }
        if (field === "birthday" || field === "expectedCloseDate") {
          if (text) {
            values[field] = importCalendarDate(text, mapping.dateFormat);
          } else if (field === "birthday") {
            values[field] = null;
          }
          continue;
        }
        if (field === "tags") {
          values.tags = [
            ...new Set(
              text
                .split("|")
                .map((tag) => tag.trim())
                .filter(Boolean)
            ),
          ];
          continue;
        }
        if (field === "currency") {
          if (!/^[a-zA-Z]{3}$/.test(text)) {
            throw new Error("Use a three-letter currency code");
          }
          values.currency = text.toUpperCase();
          continue;
        }
        if (field === "lifecycleStatus") {
          if (!["LEAD", "ACTIVE", "PAUSED"].includes(text.toUpperCase())) {
            throw new Error("Choose LEAD, ACTIVE or PAUSED");
          }
          values.lifecycleStatus = text.toUpperCase();
          continue;
        }
        if (["displayName", "title", "partyId"].includes(field) && !text) {
          throw new Error("This mapped field cannot be empty");
        }
        if (field === "stageId" && !text) {
          continue;
        }
        if (field !== "notes" && text.length > 320) {
          throw new Error("Use at most 320 characters");
        }
        values[field] = text || null;
      } catch (error) {
        errors.push({ field, message: error instanceof Error ? error.message : "Invalid value" });
      }
    }
    return { values, errors };
  }
  async definitions(tenantId: string, destination: CrmImportDestination) {
    return destination === "PEOPLE" || destination === "COMPANIES"
      ? this.customization.listCustomFields(tenantId, "party")
      : [];
  }
  async customValues(
    tenantId: string,
    destination: CrmImportDestination,
    mapping: CrmImportMapping,
    raw: string[],
    existingId?: string
  ) {
    const mapped = Object.entries(mapping.customFields);
    if (destination !== "PEOPLE" && destination !== "COMPANIES") {
      return { values: {}, beforeHash: undefined, metadataHash: undefined };
    }
    if (existingId && !mapped.length) {
      return { values: {}, beforeHash: undefined, metadataHash: undefined };
    }
    const definitions = await this.definitions(tenantId, destination);
    const before = existingId
      ? await this.custom.getEntityValues(tenantId, "party", existingId)
      : {};
    try {
      const byKey: Record<string, unknown> = {};
      for (const def of definitions) {
        if (Object.prototype.hasOwnProperty.call(before, def.id)) {
          byKey[def.key] = before[def.id];
        } else if (Object.prototype.hasOwnProperty.call(before, def.key)) {
          byKey[def.key] = before[def.key];
        }
      }
      for (const [id, index] of mapped) {
        const def = definitions.find((item) => item.id === id);
        if (!def) {
          throw new Error("A mapped custom field is unavailable");
        }
        const text = (raw[index] ?? "").trim();
        let value: unknown = text || null;
        if (text) {
          if (def.type === "DATE") {
            value = importCalendarDate(text, mapping.dateFormat);
          } else if (def.type === "BOOLEAN") {
            if (!["true", "false", "1", "0"].includes(text.toLowerCase())) {
              throw new Error("Use true, false, 1 or 0 for boolean fields");
            }
            value = ["true", "1"].includes(text.toLowerCase());
          } else if (def.type === "MULTI_SELECT") {
            value = text
              .split("|")
              .map((item) => item.trim())
              .filter(Boolean);
          } else if (def.type === "MONEY") {
            value = { amountCents: importDecimalCents(text, mapping.decimalFormat) };
          } else if (def.type === "NUMBER") {
            const number = Number(
              mapping.decimalFormat === "COMMA" ? text.replace(",", ".") : text
            );
            const pattern =
              mapping.decimalFormat === "COMMA"
                ? /^-?[0-9]+(?:,[0-9]+)?$/
                : /^-?[0-9]+(?:\.[0-9]+)?$/;
            if (
              !pattern.test(text) ||
              !Number.isFinite(number) ||
              Math.abs(number) > Number.MAX_SAFE_INTEGER
            ) {
              throw new Error("Use a finite number in the selected decimal format");
            }
            value = number;
          }
        }
        byKey[def.key] = value;
      }
      const normalized = validateAndNormalizeCustomValues(definitions, byKey);
      const result: Record<string, unknown> = {};
      for (const def of definitions) {
        if (Object.prototype.hasOwnProperty.call(normalized, def.key)) {
          result[def.id] = normalized[def.key];
        }
      }
      return {
        values: JSON.parse(JSON.stringify(result)) as Record<string, unknown>,
        beforeHash: existingId ? stableDigest(before) : undefined,
        metadataHash: this.metadataHash(definitions),
      };
    } catch (error) {
      throw new ValidationError(error instanceof Error ? error.message : "Invalid custom values");
    }
  }
  metadataHash(definitions: Awaited<ReturnType<CrmImportValuesService["definitions"]>>) {
    return stableDigest(
      definitions
        .map((def) => ({
          ...def,
          createdAt: def.createdAt.toISOString(),
          updatedAt: def.updatedAt.toISOString(),
        }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    );
  }
}
