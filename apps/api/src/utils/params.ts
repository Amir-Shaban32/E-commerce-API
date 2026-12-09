/**
 * Express 5 types route params as `string | string[]`.
 * This API only uses single-value params, so normalize them to a string.
 */
export const getParam = (
  value: string | string[] | undefined
): string | undefined => (Array.isArray(value) ? value[0] : value);
