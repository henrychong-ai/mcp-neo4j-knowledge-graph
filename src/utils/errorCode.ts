/**
 * What a log may say about an error: its code, such as that of a Neo4j error, or
 * else its name. The message, the description and the cause can hold stored text.
 */
export function errorCode(error: unknown): { code: string } {
  const { code, name } = (error ?? {}) as { code?: unknown; name?: unknown };
  return { code: String(code ?? name ?? 'unknown') };
}
