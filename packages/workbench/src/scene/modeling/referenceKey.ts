// Every active step contributes its id and output branch, including copy zero.
export function validReference(key: string, maxDepth: number): boolean {
  if (typeof key !== 'string' || key.length > 1024) return false
  const [base, ...path] = key.split('/')
  if (
    !/^(box|p[0-9]{1,12}|opening[0-9]{2,12}):[0-7](:bevel:[a-z0-9-]+(\+[a-z0-9-]+){2,})?$/.test(
      base,
    ) ||
    path.length > maxDepth
  )
    return false
  const seen = new Set<string>()
  return path.every((part, i) => {
    const [id, kind, ...args] = part.split(':')
    if (!/^op[1-9][0-9]{0,8}$/.test(id) || seen.has(id)) return false
    seen.add(id)
    if (
      kind === 'rotate' ||
      kind === 'scale' ||
      kind === 'move' ||
      kind === 'vertexSlide' ||
      kind === 'edgeSlide' ||
      kind === 'split' ||
      kind === 'mid'
    )
      return !args.length
    if (kind === 'keep' || kind === 'corner') {
      if (!/^(0|1|2|6|7|22)$/.test(args[0])) return false
      if (kind === 'keep') return args.length === 1
      return (
        args.length === 2 &&
        args[1]
          .split(';')
          .every((part) =>
            /^(f|t|e[0-9]+-[0-9]+)(,[a-zA-Z0-9%+;-]+)+$/.test(part),
          )
      )
    }
    if (!args.every((x) => /^(0|[1-9][0-9]{0,3})$/.test(x))) return false
    const [index, levels, slot] = args.map(Number)
    if (kind === 'sweep')
      return (
        i === 0 &&
        args.length === 3 &&
        [14, 16, 17, 19, 20].includes(index) &&
        slot >= 1 &&
        slot <= 64 &&
        levels <= slot
      )
    if (kind === 'mesh') return args.length === 1 && index >= 30 && index <= 39
    if (kind === 'loft')
      return (
        i === 0 &&
        levels >= 1 &&
        levels <= 64 &&
        index <= levels &&
        (args.length === 2 || (args.length === 3 && index > 0 && slot < 4096))
      )
    return (
      args.length === 1 &&
      (kind === 'mirror' || kind === 'duplicate'
        ? index <= 1
        : (kind === 'linearArray' || kind === 'radialArray') && index < 128)
    )
  })
}
