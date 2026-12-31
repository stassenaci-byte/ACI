export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
}

export function matchesJsonType(value: unknown, expectedType: string): boolean {
  switch (expectedType) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "null":
      return value === null;
    default:
      return true;
  }
}

export function validateToolArguments(
  inputSchema: Record<string, unknown>,
  requiredParams: string[],
  args: unknown
): SchemaValidationResult {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return { valid: false, errors: ["arguments must be a JSON object."] };
  }
  const argObj = args as Record<string, unknown>;
  const errors: string[] = [];

  for (const key of requiredParams) {
    const value = argObj[key];
    if (value === undefined || value === null || (typeof value === "string" && value.trim().length === 0)) {
      errors.push(`Missing required parameter: '${key}'.`);
    }
  }

  const properties =
    typeof inputSchema.properties === "object" &&
    inputSchema.properties !== null &&
    !Array.isArray(inputSchema.properties)
      ? (inputSchema.properties as Record<string, unknown>)
      : null;

  if (properties) {
    for (const [key, value] of Object.entries(argObj)) {
      if (value === undefined) continue;
      const propSchema = properties[key];
      if (!propSchema || typeof propSchema !== "object" || Array.isArray(propSchema)) continue;
      const schemaType = (propSchema as Record<string, unknown>).type;
      if (typeof schemaType === "string") {
        if (!matchesJsonType(value, schemaType)) {
          errors.push(`Parameter '${key}' must be of type '${schemaType}'.`);
        }
      } else if (Array.isArray(schemaType)) {
        const typeStrings = schemaType.filter((t): t is string => typeof t === "string");
        if (typeStrings.length > 0 && !typeStrings.some((t) => matchesJsonType(value, t))) {
          errors.push(`Parameter '${key}' must match one of types: ${typeStrings.join(", ")}.`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
