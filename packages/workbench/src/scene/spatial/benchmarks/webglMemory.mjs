export function createWebGLAllocationTracker(gl) {
  if (!gl)
    return {
      stats: () => ({
        status: 'unavailable',
        code: 'CAPABILITY_UNAVAILABLE',
        message: '缺少 WebGL 上下文',
      }),
    }
  const buffers = new Map(),
    textures = new Map(),
    renderbuffers = new Map()
  const bufferTargets = new Map(),
    textureTargets = new Map(),
    renderbufferTargets = new Map()
  let current = 0,
    peak = 0,
    requests = 0,
    mutations = 0,
    unclassified = 0
  const wrapped = [],
    unavailable = [],
    methodCoverage = {}
  function update(resources, resource, slot, bytes) {
    if (!resource) return
    let slots = resources.get(resource)
    if (!slots) resources.set(resource, (slots = new Map()))
    const previous = slots.get(slot) ?? 0
    current += bytes - previous
    slots.set(slot, bytes)
    peak = Math.max(peak, current)
    requests++
  }
  function remove(resources, resource) {
    const slots = resources.get(resource)
    if (!slots) return
    for (const bytes of slots.values()) current -= bytes
    resources.delete(resource)
  }
  const bytesOf = (data) =>
    typeof data === 'number'
      ? data
      : typeof ArrayBuffer !== 'undefined' &&
          (ArrayBuffer.isView(data) || data instanceof ArrayBuffer)
        ? data.byteLength
        : 0
  const imageBytesOf = (data) => {
    const raw = bytesOf(data)
    if (raw) return raw
    if (data && typeof data === 'object') {
      const width = Number(data.width),
        height = Number(data.height)
      if (Number.isFinite(width) && Number.isFinite(height))
        return width * height * 4
    }
    return 0
  }
  const packedTypes = new Set(
    [
      gl.UNSIGNED_SHORT_5_6_5,
      gl.UNSIGNED_SHORT_4_4_4_4,
      gl.UNSIGNED_SHORT_5_5_5_1,
    ].filter((value) => value !== undefined),
  )
  function bytesPerPixel(format, type) {
    if (packedTypes.has(type)) return 2
    const channels =
      format === gl.ALPHA ||
      format === gl.RED ||
      format === gl.LUMINANCE ||
      format === gl.DEPTH_COMPONENT ||
      format === gl.DEPTH_STENCIL
        ? 1
        : format === gl.LUMINANCE_ALPHA || format === gl.RG
          ? 2
          : format === gl.RGB || format === gl.SRGB
            ? 3
            : format === gl.RGBA || format === gl.SRGB_ALPHA
              ? 4
              : 0
    const bytes =
      type === gl.UNSIGNED_BYTE || type === gl.BYTE
        ? 1
        : type === gl.UNSIGNED_SHORT ||
            type === gl.SHORT ||
            type === gl.HALF_FLOAT
          ? 2
          : type === gl.UNSIGNED_INT ||
              type === gl.INT ||
              type === gl.FLOAT ||
              type === gl.UNSIGNED_INT_24_8
            ? 4
            : type === gl.FLOAT_32_UNSIGNED_INT_24_8_REV
              ? 8
              : 0
    return channels && bytes ? channels * bytes : 0
  }
  const storageBytes = new Map()
  const registerStorage = (format, bytes) => {
    if (format !== undefined) storageBytes.set(format, bytes)
  }
  for (const [format, bytes] of [
    [gl.R8, 1],
    [gl.R8_SNORM, 1],
    [gl.R8UI, 1],
    [gl.R8I, 1],
    [gl.R16F, 2],
    [gl.R16UI, 2],
    [gl.R16I, 2],
    [gl.R32F, 4],
    [gl.R32UI, 4],
    [gl.R32I, 4],
    [gl.RG8, 2],
    [gl.RG8_SNORM, 2],
    [gl.RG8UI, 2],
    [gl.RG8I, 2],
    [gl.RG16F, 4],
    [gl.RG16UI, 4],
    [gl.RG16I, 4],
    [gl.RG32F, 8],
    [gl.RG32UI, 8],
    [gl.RG32I, 8],
    [gl.RGB8, 3],
    [gl.SRGB8, 3],
    [gl.RGB8_SNORM, 3],
    [gl.RGB565, 2],
    [gl.RGB16F, 6],
    [gl.RGB32F, 12],
    [gl.RGBA8, 4],
    [gl.SRGB8_ALPHA8, 4],
    [gl.RGBA8_SNORM, 4],
    [gl.RGBA16F, 8],
    [gl.RGBA32F, 16],
    [gl.RGB10_A2, 4],
    [gl.R11F_G11F_B10F, 4],
    [gl.DEPTH_COMPONENT16, 2],
    [gl.DEPTH_COMPONENT24, 4],
    [gl.DEPTH_COMPONENT32F, 4],
    [gl.DEPTH24_STENCIL8, 4],
    [gl.DEPTH32F_STENCIL8, 8],
  ])
    registerStorage(format, bytes)
  function storageFormat(format) {
    return storageBytes.get(format) ?? 0
  }
  function boundTexture(target) {
    const direct = textureTargets.get(target)
    if (direct) return direct
    if (
      target >= gl.TEXTURE_CUBE_MAP_POSITIVE_X &&
      target <= gl.TEXTURE_CUBE_MAP_NEGATIVE_Z
    )
      return textureTargets.get(gl.TEXTURE_CUBE_MAP)
    return 0
  }
  function wrap(name, visitor) {
    const original = gl[name]
    if (typeof original !== 'function') {
      unavailable.push(name)
      methodCoverage[name] = {
        status: 'unavailable',
        present: false,
        wrapped: false,
        reason: 'method-missing',
      }
      return
    }
    try {
      gl[name] = function (...args) {
        const value = original.apply(gl, args)
        visitor(args, value)
        return value
      }
      wrapped.push(name)
      methodCoverage[name] = {
        status: 'wrapped',
        present: true,
        wrapped: true,
      }
    } catch {
      // 某些驱动的上下文属性不可覆盖，保持原始方法并记录覆盖缺口。
      unavailable.push(name)
      methodCoverage[name] = {
        status: 'unavailable',
        present: true,
        wrapped: false,
        reason: 'property-not-writable',
      }
    }
  }
  wrap('bindBuffer', ([target, buffer]) => {
    bufferTargets.set(target, buffer)
  })
  function bufferBytes(args) {
    const data = args[1]
    if (typeof data === 'number') return data
    const raw = bytesOf(data)
    if (!ArrayBuffer.isView(data) || args.length < 4) return raw
    const elementBytes = data.BYTES_PER_ELEMENT ?? 1
    const offset = Number.isFinite(args[3]) ? args[3] : 0
    const count = Number.isFinite(args[4]) ? args[4] : data.length - offset
    return Math.max(0, count * elementBytes)
  }
  wrap('bufferData', (args) => {
    update(buffers, bufferTargets.get(args[0]), 'data', bufferBytes(args))
  })
  wrap('bufferSubData', () => {
    mutations++
  })
  wrap('deleteBuffer', ([buffer]) => {
    remove(buffers, buffer)
  })
  wrap('bindTexture', ([target, texture]) => {
    textureTargets.set(target, texture)
  })
  function accountTexture(
    target,
    level,
    width,
    height,
    depth,
    format,
    type,
    data,
    slot,
  ) {
    const resource = boundTexture(target)
    if (!resource) return
    const pixels = width * height * depth
    const calculated = pixels * bytesPerPixel(format, type)
    const bytes = Math.max(imageBytesOf(data), calculated)
    if (!Number.isFinite(bytes) || bytes <= 0) {
      unclassified++
      return
    }
    update(textures, resource, `${slot}:${level}`, Math.round(bytes))
  }
  wrap('texImage2D', (args) => {
    if (args.length >= 9)
      accountTexture(
        args[0],
        args[1],
        args[3],
        args[4],
        1,
        args[6],
        args[7],
        args[8],
        'image',
      )
    else if (args.length >= 6) {
      const data = args[5]
      const calculated = imageBytesOf(data)
      if (calculated)
        update(
          textures,
          boundTexture(args[0]),
          'image:0',
          Math.max(calculated, bytesPerPixel(args[3], args[4])),
        )
      else unclassified++
    }
  })
  wrap('texImage3D', (args) => {
    if (args.length >= 10)
      accountTexture(
        args[0],
        args[1],
        args[3],
        args[4],
        args[5],
        args[7],
        args[8],
        args[9],
        'image',
      )
  })
  wrap('texSubImage2D', () => {
    mutations++
  })
  wrap('texSubImage3D', () => {
    mutations++
  })
  function compressedBytes(args) {
    if (ArrayBuffer.isView(args[6]) && args.length >= 9) {
      const raw = args[6].byteLength
      const offset = Number.isFinite(args[7]) ? args[7] : 0
      const length = Number.isFinite(args[8]) && args[8] > 0 ? args[8] : null
      return length === null ? Math.max(0, raw - offset) : length
    }
    for (let i = args.length - 1; i >= 6; i--) {
      const bytes = bytesOf(args[i])
      if (bytes > 0) return bytes
    }
    return typeof args[6] === 'number' && Number.isFinite(args[6]) ? args[6] : 0
  }
  wrap('compressedTexImage2D', (args) => {
    const bytes = compressedBytes(args)
    if (bytes > 0)
      update(textures, boundTexture(args[0]), `compressed:${args[1]}`, bytes)
    else unclassified++
  })
  wrap('compressedTexImage3D', (args) => {
    const bytes = compressedBytes(args)
    if (bytes > 0)
      update(textures, boundTexture(args[0]), `compressed:${args[1]}`, bytes)
    else unclassified++
  })
  wrap('compressedTexSubImage2D', () => {
    mutations++
  })
  wrap('compressedTexSubImage3D', () => {
    mutations++
  })
  function storageLevels(levels, width, height, depth, bpp) {
    let bytes = 0
    for (let level = 0; level < levels; level++) {
      bytes +=
        Math.max(1, width >> level) *
        Math.max(1, height >> level) *
        Math.max(1, depth >> level) *
        bpp
    }
    return bytes
  }
  wrap('texStorage2D', (args) => {
    const bpp = storageFormat(args[2])
    if (bpp)
      update(
        textures,
        boundTexture(args[0]),
        'storage',
        storageLevels(args[1], args[3], args[4], 1, bpp),
      )
    else unclassified++
  })
  wrap('texStorage3D', (args) => {
    const bpp = storageFormat(args[2])
    if (bpp)
      update(
        textures,
        boundTexture(args[0]),
        'storage',
        storageLevels(args[1], args[3], args[4], args[5], bpp),
      )
    else unclassified++
  })
  wrap('texStorage2DMultisample', (args) => {
    const bpp = storageFormat(args[2]),
      samples = args[1],
      width = args[3],
      height = args[4]
    if (
      bpp &&
      Number.isInteger(samples) &&
      samples > 0 &&
      Number.isFinite(width) &&
      Number.isFinite(height)
    )
      update(
        textures,
        boundTexture(args[0]),
        'multisample',
        Math.round(width * height * samples * bpp),
      )
    else unclassified++
  })
  wrap('texStorage3DMultisample', (args) => {
    const bpp = storageFormat(args[2]),
      samples = args[1],
      width = args[3],
      height = args[4],
      depth = args[5]
    if (
      bpp &&
      Number.isInteger(samples) &&
      samples > 0 &&
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      Number.isFinite(depth)
    )
      update(
        textures,
        boundTexture(args[0]),
        'multisample3d',
        Math.round(width * height * depth * samples * bpp),
      )
    else unclassified++
  })
  wrap('deleteTexture', ([texture]) => {
    remove(textures, texture)
  })
  wrap('bindRenderbuffer', ([target, renderbuffer]) => {
    renderbufferTargets.set(target, renderbuffer)
  })
  wrap('renderbufferStorage', (args) => {
    const bpp = storageFormat(args[1])
    if (bpp)
      update(
        renderbuffers,
        renderbufferTargets.get(args[0]),
        'storage',
        args[2] * args[3] * bpp,
      )
    else unclassified++
  })
  wrap('renderbufferStorageMultisample', (args) => {
    const bpp = storageFormat(args[2]),
      samples = args[1],
      width = args[3],
      height = args[4]
    if (
      bpp &&
      Number.isInteger(samples) &&
      samples > 0 &&
      Number.isFinite(width) &&
      Number.isFinite(height)
    )
      update(
        renderbuffers,
        renderbufferTargets.get(args[0]),
        'multisample',
        Math.round(width * height * samples * bpp),
      )
    else unclassified++
  })
  wrap('deleteRenderbuffer', ([renderbuffer]) => {
    remove(renderbuffers, renderbuffer)
  })
  return {
    stats: () => ({
      status: 'available',
      method: 'webgl-api-allocation-accounting',
      scope: 'client-requested-buffer-texture-renderbuffer-storage',
      currentBytes: current,
      peakBytes: peak,
      buffers: buffers.size,
      textures: textures.size,
      renderbuffers: renderbuffers.size,
      requests,
      mutations,
      unclassified,
      coverage: {
        wrapped,
        unavailable,
        methods: methodCoverage,
        multisample: {
          texStorage2DMultisample: methodCoverage.texStorage2DMultisample,
          texStorage3DMultisample: methodCoverage.texStorage3DMultisample,
          renderbufferStorageMultisample:
            methodCoverage.renderbufferStorageMultisample,
        },
      },
      limits: {
        vram: 'not-exposed-by-webgl',
        message:
          '该数值为实际 API 请求的存储字节估算；驱动显存由外部驱动采样器记录，WebGL 本身不提供查询接口',
      },
    }),
  }
}
