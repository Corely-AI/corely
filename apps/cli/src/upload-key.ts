/** An upload key also travels as an HTTP header, so it is limited to header-safe characters. */
export const uploadKeyPattern = /^[A-Za-z0-9._:-]{1,128}$/;
export const uploadKeyHint =
  "Use an --upload-key of 1 to 128 letters, digits, dots, underscores, colons or hyphens.";
