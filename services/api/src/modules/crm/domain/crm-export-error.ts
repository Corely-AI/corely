import { ValidationError } from "@corely/kernel";
export class CrmExportLimitError extends ValidationError {
  constructor() {
    super("Narrow the export to at most 1,000 records and 2 MB");
  }
}
