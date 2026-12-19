// Pipe literals deliberately exclude objects. Reconstruct the typed value
// from the authority's schema, never from a caller-provided type tag.
export function propertyLiteral(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value
  if ('r' in value && 'g' in value && 'b' in value && 'a' in value)
    return [value.r, value.g, value.b, value.a]
  if ('type' in value && (value.type === 'image' || value.type === 'file'))
    return 'id' in value ? value.id ?? '' : ''
  throw new Error('Unsupported property value')
}
