/** An upload key also travels as an HTTP header, so it is limited to header-safe characters. */
export const uploadKeyPattern = /^[A-Za-z0-9._:-]{1,128}$/;
export const uploadKeyHint =
  "Use an --upload-key of 1 to 128 letters, digits, dots, underscores, colons or hyphens.";

/**
 * CRM import keys predate the pattern above, and the CRM import API accepts any key of 1 to 128
 * characters. This rejects only keys that could never be sent as a header, so a key an earlier
 * CLI version accepted still identifies the same import.
 */
export const crmUploadKeyPattern = /^[^\0\r\n\u0100-\uffff]{1,128}$/;
export const crmUploadKeyHint =
  "Use an --upload-key of 1 to 128 characters without line breaks or characters outside Latin-1.";
