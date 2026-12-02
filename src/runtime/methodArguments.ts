/** Read named Action arguments without changing direct/positional component calls.
 * Own-property checks preserve explicit null, false, zero and empty values.
 */
export function methodArguments(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const inputs = record.inputs && typeof record.inputs === 'object' && !Array.isArray(record.inputs)
    ? record.inputs as Record<string, unknown> : undefined;
  const args = Object.prototype.hasOwnProperty.call(record, 'args') ? record.args : inputs?.args;
  if (args && typeof args === 'object' && !Array.isArray(args)) return args as Record<string, unknown>;
  return inputs;
}

export function methodArgument(value: unknown, name: string): unknown {
  const args = methodArguments(value);
  return args ? args[name] : value;
}
