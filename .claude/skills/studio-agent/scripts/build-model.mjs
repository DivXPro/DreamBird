#!/usr/bin/env node
/**
 * build-model.mjs — build `assets.saveModel` args from a declarative
 * low/mid-poly recipe. Requires the repository's `three` dependency.
 *
 * Usage:
 *   node build-model.mjs <recipe.json|-> [--out model.json]
 *     [--max-vertices n] [--max-bytes n]
 */

import {readFile, writeFile} from 'node:fs/promises'
import * as THREE from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'

const DEFAULT_MAX_VERTICES = 200_000
const DEFAULT_MAX_BYTES = 1024 * 1024
const MAX_RADIAL_SEGMENTS = 256
const MAX_TUBULAR_SEGMENTS = 512
const MAX_DETAIL = 6
const MAX_CURVE_SEGMENTS = 64
const MAX_STEPS = 64
const MAX_BEVEL_SEGMENTS = 16

class BuildError extends Error {
  constructor(code, message, details, exitCode = 1) {
    super(message)
    this.code = code
    this.details = details
    this.exitCode = exitCode
  }
}

function fail(code, message, details) {
  throw new BuildError(code, message, details)
}

function record(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('INVALID_ARGUMENT', `${label} must be an object`)
  }
  return value
}

function number(
  value,
  label,
  {min = -Infinity, max = Infinity, integer = false} = {},
) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('INVALID_ARGUMENT', `${label} must be a finite number`)
  }
  if (!Number.isFinite(Math.fround(value))) {
    fail('INVALID_ARGUMENT', `${label} exceeds the Float32 range`)
  }
  if (integer && !Number.isInteger(value)) {
    fail('INVALID_ARGUMENT', `${label} must be an integer`)
  }
  if (value < min || value > max) {
    fail('INVALID_ARGUMENT', `${label} must be between ${min} and ${max}`)
  }
  return value
}

function optionalNumber(obj, key, label, options, fallback) {
  return obj[key] === undefined
    ? fallback
    : number(obj[key], `${label}.${key}`, options)
}

function optionalBoolean(obj, key, label, fallback) {
  if (obj[key] === undefined) return fallback
  if (typeof obj[key] !== 'boolean') {
    fail('INVALID_ARGUMENT', `${label}.${key} must be a boolean`)
  }
  return obj[key]
}

function requiredString(obj, key, label) {
  const value = obj[key]
  if (typeof value !== 'string' || value.trim() === '') {
    fail('INVALID_ARGUMENT', `${label} must be a non-empty string`)
  }
  return value
}

function optionalString(obj, key, label, fallback) {
  return obj[key] === undefined ? fallback : requiredString(obj, key, label)
}

function vec3(value, label) {
  const v = record(value, label)
  return {
    x: number(v.x, `${label}.x`),
    y: number(v.y, `${label}.y`),
    z: number(v.z, `${label}.z`),
  }
}

function point(value, label, size) {
  if (!Array.isArray(value) || value.length !== size) {
    fail('INVALID_ARGUMENT', `${label} must be an array of ${size} numbers`)
  }
  return value.map((entry, index) => number(entry, `${label}[${index}]`))
}

function pointList(value, label, size, minLength) {
  if (!Array.isArray(value) || value.length < minLength) {
    fail(
      'INVALID_ARGUMENT',
      `${label} must contain at least ${minLength} points`,
    )
  }
  return value.map((entry, index) => point(entry, `${label}[${index}]`, size))
}

function numberList(value, label, {multipleOf, integer = false} = {}) {
  if (!Array.isArray(value) || value.length === 0) {
    fail('INVALID_ARGUMENT', `${label} must be a non-empty array of numbers`)
  }
  if (multipleOf !== undefined && value.length % multipleOf !== 0) {
    fail(
      'INVALID_ARGUMENT',
      `${label} length must be a multiple of ${multipleOf}`,
    )
  }
  return value.map((entry, index) =>
    number(entry, `${label}[${index}]`, {integer}),
  )
}

function optionalColor(obj, label) {
  if (obj.color === undefined) return undefined
  if (typeof obj.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(obj.color)) {
    fail('INVALID_ARGUMENT', `${label}.color must be #RRGGBB`)
  }
  return obj.color
}

function checkKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      fail('INVALID_ARGUMENT', `${label}.${key} is not a supported field`, {
        allowed,
      })
    }
  }
}

function pointPath(points, label) {
  if (!Array.isArray(points) || points.length < 3) {
    fail('INVALID_ARGUMENT', `${label} must contain at least 3 points`)
  }
  const parsed = points.map((entry, index) =>
    point(entry, `${label}[${index}]`, 2),
  )
  return parsed
}

function writePath(path, points) {
  path.moveTo(points[0][0], points[0][1])
  for (const [x, y] of points.slice(1)) path.lineTo(x, y)
  path.closePath()
  return path
}

function shapePath(points, label) {
  const parsed = pointPath(points, label)
  const path = new THREE.Path()
  return writePath(path, parsed)
}

function buildExtrudeShape(part, label) {
  const outline = pointPath(part.outline, `${label}.outline`)
  const shape = new THREE.Shape()
  writePath(shape, outline)
  if (part.holes !== undefined) {
    if (!Array.isArray(part.holes)) {
      fail('INVALID_ARGUMENT', `${label}.holes must be an array`)
    }
    for (const [index, hole] of part.holes.entries()) {
      shape.holes.push(shapePath(hole, `${label}.holes[${index}]`))
    }
  }
  return shape
}

function buildGeometry(part, shape, label) {
  switch (shape) {
    case 'box': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'width',
          'height',
          'depth',
          'widthSegments',
          'heightSegments',
          'depthSegments',
        ],
        label,
      )
      return new THREE.BoxGeometry(
        optionalNumber(part, 'width', label, {min: 0.000001}, 1),
        optionalNumber(part, 'height', label, {min: 0.000001}, 1),
        optionalNumber(part, 'depth', label, {min: 0.000001}, 1),
        optionalNumber(
          part,
          'widthSegments',
          label,
          {min: 1, max: MAX_RADIAL_SEGMENTS, integer: true},
          1,
        ),
        optionalNumber(
          part,
          'heightSegments',
          label,
          {min: 1, max: MAX_RADIAL_SEGMENTS, integer: true},
          1,
        ),
        optionalNumber(
          part,
          'depthSegments',
          label,
          {min: 1, max: MAX_RADIAL_SEGMENTS, integer: true},
          1,
        ),
      )
    }
    case 'roundedBox': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'width',
          'height',
          'depth',
          'segments',
          'radius',
        ],
        label,
      )
      const width = optionalNumber(part, 'width', label, {min: 0.000001}, 1)
      const height = optionalNumber(part, 'height', label, {min: 0.000001}, 1)
      const depth = optionalNumber(part, 'depth', label, {min: 0.000001}, 1)
      const radius = optionalNumber(part, 'radius', label, {min: 0.000001}, 0.1)
      if (radius > Math.min(width, height, depth) / 2) {
        fail(
          'INVALID_ARGUMENT',
          `${label}.radius must be at most half of the smallest dimension`,
        )
      }
      return new RoundedBoxGeometry(
        width,
        height,
        depth,
        optionalNumber(
          part,
          'segments',
          label,
          {min: 1, max: 16, integer: true},
          2,
        ),
        radius,
      )
    }
    case 'sphere': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'radius',
          'widthSegments',
          'heightSegments',
          'phiStart',
          'phiLength',
          'thetaStart',
          'thetaLength',
        ],
        label,
      )
      return new THREE.SphereGeometry(
        optionalNumber(part, 'radius', label, {min: 0.000001}, 1),
        optionalNumber(
          part,
          'widthSegments',
          label,
          {min: 3, max: MAX_RADIAL_SEGMENTS, integer: true},
          16,
        ),
        optionalNumber(
          part,
          'heightSegments',
          label,
          {min: 2, max: MAX_RADIAL_SEGMENTS, integer: true},
          12,
        ),
        optionalNumber(part, 'phiStart', label, {}, 0),
        optionalNumber(part, 'phiLength', label, {}, Math.PI * 2),
        optionalNumber(part, 'thetaStart', label, {}, 0),
        optionalNumber(part, 'thetaLength', label, {}, Math.PI),
      )
    }
    case 'icosahedron': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'radius',
          'detail',
        ],
        label,
      )
      return new THREE.IcosahedronGeometry(
        optionalNumber(part, 'radius', label, {min: 0.000001}, 1),
        optionalNumber(
          part,
          'detail',
          label,
          {min: 0, max: MAX_DETAIL, integer: true},
          0,
        ),
      )
    }
    case 'cylinder': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'radiusTop',
          'radiusBottom',
          'height',
          'radialSegments',
          'heightSegments',
          'openEnded',
        ],
        label,
      )
      return new THREE.CylinderGeometry(
        optionalNumber(part, 'radiusTop', label, {min: 0}, 0.5),
        optionalNumber(part, 'radiusBottom', label, {min: 0}, 0.5),
        optionalNumber(part, 'height', label, {min: 0.000001}, 1),
        optionalNumber(
          part,
          'radialSegments',
          label,
          {min: 3, max: MAX_RADIAL_SEGMENTS, integer: true},
          12,
        ),
        optionalNumber(
          part,
          'heightSegments',
          label,
          {min: 1, max: MAX_RADIAL_SEGMENTS, integer: true},
          1,
        ),
        optionalBoolean(part, 'openEnded', label, false),
      )
    }
    case 'cone': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'radius',
          'height',
          'radialSegments',
          'heightSegments',
          'openEnded',
        ],
        label,
      )
      return new THREE.ConeGeometry(
        optionalNumber(part, 'radius', label, {min: 0.000001}, 0.5),
        optionalNumber(part, 'height', label, {min: 0.000001}, 1),
        optionalNumber(
          part,
          'radialSegments',
          label,
          {min: 3, max: MAX_RADIAL_SEGMENTS, integer: true},
          12,
        ),
        optionalNumber(
          part,
          'heightSegments',
          label,
          {min: 1, max: MAX_RADIAL_SEGMENTS, integer: true},
          1,
        ),
        optionalBoolean(part, 'openEnded', label, false),
      )
    }
    case 'torus': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'radius',
          'tube',
          'radialSegments',
          'tubularSegments',
          'arc',
        ],
        label,
      )
      return new THREE.TorusGeometry(
        optionalNumber(part, 'radius', label, {min: 0.000001}, 1),
        optionalNumber(part, 'tube', label, {min: 0.000001}, 0.3),
        optionalNumber(
          part,
          'radialSegments',
          label,
          {min: 3, max: MAX_RADIAL_SEGMENTS, integer: true},
          8,
        ),
        optionalNumber(
          part,
          'tubularSegments',
          label,
          {min: 3, max: MAX_TUBULAR_SEGMENTS, integer: true},
          24,
        ),
        optionalNumber(part, 'arc', label, {min: 0}, Math.PI * 2),
      )
    }
    case 'capsule': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'radius',
          'length',
          'capSegments',
          'radialSegments',
        ],
        label,
      )
      return new THREE.CapsuleGeometry(
        optionalNumber(part, 'radius', label, {min: 0.000001}, 0.5),
        optionalNumber(part, 'length', label, {min: 0}, 1),
        optionalNumber(
          part,
          'capSegments',
          label,
          {min: 1, max: MAX_RADIAL_SEGMENTS, integer: true},
          4,
        ),
        optionalNumber(
          part,
          'radialSegments',
          label,
          {min: 3, max: MAX_RADIAL_SEGMENTS, integer: true},
          12,
        ),
      )
    }
    case 'plane': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'width',
          'height',
          'widthSegments',
          'heightSegments',
        ],
        label,
      )
      return new THREE.PlaneGeometry(
        optionalNumber(part, 'width', label, {min: 0.000001}, 1),
        optionalNumber(part, 'height', label, {min: 0.000001}, 1),
        optionalNumber(
          part,
          'widthSegments',
          label,
          {min: 1, max: MAX_RADIAL_SEGMENTS, integer: true},
          1,
        ),
        optionalNumber(
          part,
          'heightSegments',
          label,
          {min: 1, max: MAX_RADIAL_SEGMENTS, integer: true},
          1,
        ),
      )
    }
    case 'lathe': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'profile',
          'segments',
          'phiStart',
          'phiLength',
        ],
        label,
      )
      if (!Array.isArray(part.profile) || part.profile.length < 2) {
        fail(
          'INVALID_ARGUMENT',
          `${label}.profile must contain at least 2 points`,
        )
      }
      const profile = part.profile.map((entry, index) =>
        point(entry, `${label}.profile[${index}]`, 2),
      )
      return new THREE.LatheGeometry(
        profile.map(([x, y]) => new THREE.Vector2(x, y)),
        optionalNumber(
          part,
          'segments',
          label,
          {min: 3, max: MAX_TUBULAR_SEGMENTS, integer: true},
          16,
        ),
        optionalNumber(part, 'phiStart', label, {}, 0),
        optionalNumber(part, 'phiLength', label, {}, Math.PI * 2),
      )
    }
    case 'extrude': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'outline',
          'holes',
          'depth',
          'bevelEnabled',
          'bevelSize',
          'bevelThickness',
          'bevelSegments',
          'steps',
          'curveSegments',
        ],
        label,
      )
      return new THREE.ExtrudeGeometry(buildExtrudeShape(part, label), {
        depth: optionalNumber(part, 'depth', label, {min: 0.000001}, 1),
        bevelEnabled: optionalBoolean(part, 'bevelEnabled', label, false),
        bevelSize: optionalNumber(part, 'bevelSize', label, {min: 0}, 0.05),
        bevelThickness: optionalNumber(
          part,
          'bevelThickness',
          label,
          {min: 0},
          0.05,
        ),
        bevelSegments: optionalNumber(
          part,
          'bevelSegments',
          label,
          {min: 1, max: MAX_BEVEL_SEGMENTS, integer: true},
          3,
        ),
        steps: optionalNumber(
          part,
          'steps',
          label,
          {min: 1, max: MAX_STEPS, integer: true},
          1,
        ),
        curveSegments: optionalNumber(
          part,
          'curveSegments',
          label,
          {min: 1, max: MAX_CURVE_SEGMENTS, integer: true},
          8,
        ),
      })
    }
    case 'tube': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'path',
          'tubularSegments',
          'radius',
          'radialSegments',
          'closed',
        ],
        label,
      )
      const path = pointList(part.path, `${label}.path`, 3, 2)
      return new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(
          path.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
          optionalBoolean(part, 'closed', label, false),
        ),
        optionalNumber(
          part,
          'tubularSegments',
          label,
          {min: 2, max: MAX_TUBULAR_SEGMENTS, integer: true},
          32,
        ),
        optionalNumber(part, 'radius', label, {min: 0.000001}, 0.2),
        optionalNumber(
          part,
          'radialSegments',
          label,
          {min: 3, max: MAX_RADIAL_SEGMENTS, integer: true},
          8,
        ),
        optionalBoolean(part, 'closed', label, false),
      )
    }
    case 'torusKnot': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'radius',
          'tube',
          'tubularSegments',
          'radialSegments',
          'p',
          'q',
        ],
        label,
      )
      return new THREE.TorusKnotGeometry(
        optionalNumber(part, 'radius', label, {min: 0.000001}, 1),
        optionalNumber(part, 'tube', label, {min: 0.000001}, 0.3),
        optionalNumber(
          part,
          'tubularSegments',
          label,
          {min: 3, max: MAX_TUBULAR_SEGMENTS, integer: true},
          64,
        ),
        optionalNumber(
          part,
          'radialSegments',
          label,
          {min: 3, max: MAX_RADIAL_SEGMENTS, integer: true},
          8,
        ),
        optionalNumber(part, 'p', label, {min: 1, integer: true}, 2),
        optionalNumber(part, 'q', label, {min: 1, integer: true}, 3),
      )
    }
    case 'custom': {
      checkKeys(
        part,
        [
          'shape',
          'name',
          'color',
          'shading',
          'position',
          'rotation',
          'scale',
          'positions',
          'indices',
        ],
        label,
      )
      const positions = numberList(part.positions, `${label}.positions`, {
        multipleOf: 3,
      })
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(positions, 3),
      )
      if (part.indices !== undefined) {
        const indices = numberList(part.indices, `${label}.indices`, {
          multipleOf: 3,
          integer: true,
        })
        for (const index of indices) {
          if (index < 0 || index >= positions.length / 3) {
            fail(
              'INVALID_ARGUMENT',
              `${label}.indices contains an out-of-range vertex index`,
            )
          }
        }
        geometry.setIndex(indices)
      }
      return geometry
    }
    default:
      fail('INVALID_ARGUMENT', `${label}.shape is not supported: ${shape}`, {
        supportedShapes: [
          'box',
          'roundedBox',
          'sphere',
          'icosahedron',
          'cylinder',
          'cone',
          'torus',
          'capsule',
          'plane',
          'lathe',
          'extrude',
          'tube',
          'torusKnot',
          'custom',
        ],
      })
  }
}

function round6(value) {
  const rounded = Math.round(value * 1e6) / 1e6
  return Object.is(rounded, -0) ? 0 : rounded
}

function extractMeshData(geometry, shading, label) {
  let source =
    shading === 'flat' && geometry.index ? geometry.toNonIndexed() : geometry
  if (shading === 'smooth' && !source.index) {
    source.deleteAttribute('normal')
    source.deleteAttribute('uv')
    source = mergeVertices(source)
  }
  const attribute = source.getAttribute('position')
  if (!attribute || attribute.count === 0) {
    fail('INVALID_ARGUMENT', `${label} produced no vertices`)
  }
  const positions = []
  for (let index = 0; index < attribute.count; index += 1) {
    positions.push(
      round6(attribute.getX(index)),
      round6(attribute.getY(index)),
      round6(attribute.getZ(index)),
    )
  }
  let indices
  if (source.index) {
    indices = Array.from(source.index.array)
  }
  if (positions.length < 9) {
    fail('INVALID_ARGUMENT', `${label} must produce at least one triangle`)
  }
  if (indices && indices.length < 3) {
    fail('INVALID_ARGUMENT', `${label} must produce at least one triangle`)
  }
  if (!indices && positions.length % 9 !== 0) {
    fail('INVALID_ARGUMENT', `${label} produced an incomplete triangle list`)
  }
  if (indices) {
    for (const index of indices) {
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= positions.length / 3
      ) {
        fail('INVALID_ARGUMENT', `${label} produced an invalid vertex index`)
      }
    }
  }
  return {positions, indices}
}

function parseRecipe(text) {
  let recipe
  try {
    recipe = JSON.parse(text)
  } catch {
    fail('INVALID_ARGUMENT', 'recipe is not valid JSON')
  }
  return record(recipe, 'recipe')
}

function buildModel(recipe, {maxVertices, maxBytes}) {
  checkKeys(recipe, ['name', 'parts'], 'recipe')
  const name = requiredString(recipe, 'name', 'recipe.name')
  if (!Array.isArray(recipe.parts) || recipe.parts.length === 0) {
    fail('INVALID_ARGUMENT', 'recipe.parts must be a non-empty array')
  }
  const meshes = []
  let vertexCount = 0
  for (const [index, rawPart] of recipe.parts.entries()) {
    const label = `recipe.parts[${index}]`
    const part = record(rawPart, label)
    const shape = requiredString(part, 'shape', `${label}.shape`)
    const shading = optionalString(
      part,
      'shading',
      `${label}.shading`,
      'smooth',
    )
    if (shading !== 'flat' && shading !== 'smooth') {
      fail('INVALID_ARGUMENT', `${label}.shading must be "flat" or "smooth"`)
    }
    const geometry = buildGeometry(part, shape, label)
    const {positions, indices} = extractMeshData(geometry, shading, label)
    vertexCount += positions.length / 3
    if (vertexCount > maxVertices) {
      fail(
        'MODEL_TOO_LARGE',
        `model exceeds the vertex limit (${vertexCount} > ${maxVertices})`,
        {vertexCount, maxVertices},
      )
    }
    const mesh = {positions}
    if (indices) mesh.indices = indices
    if (part.name !== undefined) {
      mesh.name = requiredString(part, 'name', `${label}.name`)
    }
    const color = optionalColor(part, label)
    if (color !== undefined) mesh.color = color
    if (part.position !== undefined) {
      mesh.position = vec3(part.position, `${label}.position`)
    }
    if (part.rotation !== undefined) {
      mesh.rotation = vec3(part.rotation, `${label}.rotation`)
    }
    if (part.scale !== undefined) {
      mesh.scale = vec3(part.scale, `${label}.scale`)
    }
    meshes.push(mesh)
  }
  const model = {name, meshes}
  if (maxBytes > 0) {
    const bytes = Buffer.byteLength(JSON.stringify(model))
    if (bytes > maxBytes) {
      fail(
        'MODEL_TOO_LARGE',
        `serialized args exceed the byte limit (${bytes} > ${maxBytes})`,
        {bytes, maxBytes, vertexCount},
      )
    }
  }
  return model
}

function parsePositiveInt(raw, flag) {
  if (!/^\d+$/.test(raw)) {
    fail('USAGE', `--${flag} must be a non-negative integer`, undefined, 2)
  }
  const value = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(value)) {
    fail('USAGE', `--${flag} must be a non-negative integer`, undefined, 2)
  }
  return value
}

function parseArgs(argv) {
  const flags = {}
  const positional = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      flags.help = true
      continue
    }
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=')
      const key = equals === -1 ? arg.slice(2) : arg.slice(2, equals)
      if (!['out', 'max-vertices', 'max-bytes'].includes(key)) {
        fail('USAGE', `unknown flag: --${key}`, undefined, 2)
      }
      const value = equals === -1 ? argv[index + 1] : arg.slice(equals + 1)
      if (value === undefined) {
        fail('USAGE', `--${key} requires a value`, undefined, 2)
      }
      if (equals === -1) index += 1
      flags[key] = value
    } else {
      positional.push(arg)
    }
  }
  return {flags, positional}
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

async function readRecipe(path) {
  if (path === '-') return readStdin()
  try {
    return await readFile(path, 'utf8')
  } catch (cause) {
    fail('INVALID_ARGUMENT', `cannot read recipe: ${path}`, {
      cause: cause?.message ?? String(cause),
    })
  }
}

const HELP = `build-model — Workbench low/mid-poly model recipe builder

用法:
  build-model.mjs <recipe.json|-> [--out model.json]
    [--max-vertices n] [--max-bytes n]

输入:
  一个 JSON 配方:{name, parts:[{shape, name?, color?, shading?, position?,
  rotation?, scale?, ...shape 参数}]}。

支持的 shape:
  box, roundedBox, sphere, icosahedron, cylinder, cone, torus, capsule, plane,
  lathe, extrude, tube, torusKnot, custom

输出:
  stdout 输出与 assets.saveModel 参数一致的 JSON;--out 同时写文件。
  默认按 HTTP 桥接 1 MiB 命令上限检查序列化大小;--max-bytes 0 关闭。

注意:
  需要仓库根目录的 three 依赖。高保真资产请用 assets.importModel 导入
  GLB/GLTF/FBX,不要用本脚本重建。
`

async function main() {
  const {flags, positional} = parseArgs(process.argv.slice(2))
  if (flags.help) {
    process.stdout.write(HELP)
    return
  }
  const [recipePath] = positional
  if (!recipePath) {
    fail('USAGE', 'a recipe path (or - for stdin) is required', undefined, 2)
  }
  const maxVertices =
    flags['max-vertices'] === undefined
      ? DEFAULT_MAX_VERTICES
      : parsePositiveInt(flags['max-vertices'], 'max-vertices')
  const maxBytes =
    flags['max-bytes'] === undefined
      ? DEFAULT_MAX_BYTES
      : parsePositiveInt(flags['max-bytes'], 'max-bytes')
  const recipe = parseRecipe(await readRecipe(recipePath))
  const model = buildModel(recipe, {maxVertices, maxBytes})
  const text = `${JSON.stringify(model, null, 2)}\n`
  if (flags.out !== undefined && flags.out !== '-') {
    try {
      await writeFile(flags.out, text)
    } catch (cause) {
      fail('INVALID_ARGUMENT', `cannot write output: ${flags.out}`, {
        cause: cause?.message ?? String(cause),
      })
    }
  }
  process.stdout.write(text)
}

function toEnvelope(error) {
  const payload = {
    code: error?.code ?? 'BUILD_ERROR',
    message: error?.message ?? String(error),
  }
  if (error?.details !== undefined) payload.details = error.details
  return JSON.stringify({ok: false, error: payload}, null, 2)
}

main().catch((error) => {
  process.stderr.write(`${toEnvelope(error)}\n`)
  process.exit(error instanceof BuildError ? error.exitCode : 1)
})
