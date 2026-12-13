import {Box3, Matrix3, Raycaster, Vector3} from 'three'
import type {Group, Intersection, SkinnedMesh} from 'three'
import {prepareStaticMeshPicking} from '../../staticMeshPicking'
import {AgentApiError} from '../errors'
import {parseSceneObjectId} from '../objectIds'
import {resolveSceneSheetObject} from '../objectResolver'
import type {AgentCommandRegistry} from '../registry'
import type {AgentRuntime} from '../runtime'
import {requireObject, requireString} from '../validation'

export type SeatContact = {
  status: 'separated' | 'contact' | 'penetrating' | 'no_surface'
  signedDistance: number | null
  characterPoint: number[] | null
  seatPoint: number[] | null
  sampleCount: number
  candidateCount: number
  tolerance: number
}

export type GeometryApi = {
  measureSeatContact(args: {
    characterId: string
    seatId: string
  }): Promise<SeatContact>
}

export function measureSeatContact(character: Group, seat: Group): SeatContact {
  character.updateWorldMatrix(true, true)
  character.updateMatrixWorld(true)
  seat.updateWorldMatrix(true, true)
  const candidates: Vector3[] = []
  character.traverse((object) => {
    const mesh = object as SkinnedMesh
    if (!mesh.isSkinnedMesh) return
    mesh.skeleton.update()
    const hipsIndex = mesh.skeleton.bones.findIndex((bone) =>
      /^(mixamorig[:_]?hips|hips|pelvis)$/i.test(bone.name),
    )
    if (hipsIndex < 0) return
    const hips = mesh.skeleton.bones[hipsIndex]!
    const hipsY = hips.getWorldPosition(new Vector3()).y
    const indices = mesh.geometry.getAttribute('skinIndex')
    const weights = mesh.geometry.getAttribute('skinWeight')
    const positions = mesh.geometry.getAttribute('position')
    if (!indices || !weights || !positions) return
    const readComponent = (
      attribute: typeof indices,
      index: number,
      component: number,
    ) =>
      component === 0
        ? attribute.getX(index)
        : component === 1
          ? attribute.getY(index)
          : component === 2
            ? attribute.getZ(index)
            : attribute.getW(index)
    for (let index = 0; index < positions.count; index++) {
      let weight = 0
      for (let component = 0; component < 4; component++) {
        if (readComponent(indices, index, component) === hipsIndex)
          weight += readComponent(weights, index, component)
      }
      if (weight < 0.25) continue
      const point = mesh.getVertexPosition(index, new Vector3())
      mesh.localToWorld(point)
      if (point.y <= hipsY + 1e-6) candidates.push(point)
    }
  })
  if (!candidates.length)
    throw new AgentApiError(
      'INVALID_STATE',
      '无法找到臀部蒙皮顶点；需要受 hips/pelvis 骨骼影响的模型',
    )

  const bounds = new Box3().setFromObject(seat)
  const tolerance = 0.005
  const result: SeatContact = {
    status: 'no_surface',
    signedDistance: null,
    characterPoint: null,
    seatPoint: null,
    sampleCount: 0,
    candidateCount: candidates.length,
    tolerance,
  }
  if (bounds.isEmpty()) return result
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const hits: Intersection[] = []
  const normalMatrix = new Matrix3()
  const normal = new Vector3()
  const upwardHits = (x: number, z: number) => {
    ray.ray.origin.set(x, bounds.max.y + 0.01, z)
    hits.length = 0
    return ray.intersectObject(seat, true, hits).filter((intersection) => {
      if (!intersection.face) return false
      normalMatrix.getNormalMatrix(intersection.object.matrixWorld)
      return (
        normal.copy(intersection.face.normal).applyNormalMatrix(normalMatrix)
          .y > 0.5
      )
    })
  }
  const band = Math.max(0.01, (bounds.max.y - bounds.min.y) * 0.025)
  const levels = new Map<number, Map<number, number>>()
  const gridSize = 20
  for (let x = 0; x < gridSize; x++) {
    for (let z = 0; z < gridSize; z++) {
      const worldX =
        bounds.min.x + ((x + 0.5) / gridSize) * (bounds.max.x - bounds.min.x)
      const worldZ =
        bounds.min.z + ((z + 0.5) / gridSize) * (bounds.max.z - bounds.min.z)
      const column = x * gridSize + z
      for (const hit of upwardHits(worldX, worldZ)) {
        const level = Math.floor(hit.point.y / band)
        let columns = levels.get(level)
        if (!columns) levels.set(level, (columns = new Map()))
        columns.set(column, hit.point.y)
      }
    }
  }
  let supportHeight: number | undefined
  let supportCount = 0
  for (const level of levels.keys()) {
    const columns = new Map<number, number>()
    for (const neighbour of [level - 1, level, level + 1]) {
      for (const [column, height] of levels.get(neighbour) ?? [])
        columns.set(column, height)
    }
    const height =
      [...columns.values()].reduce((sum, value) => sum + value, 0) /
      columns.size
    if (
      columns.size > supportCount ||
      (columns.size === supportCount &&
        (supportHeight === undefined || height < supportHeight))
    ) {
      supportHeight = height
      supportCount = columns.size
    }
  }
  if (supportHeight === undefined) return result
  const stride = Math.max(1, Math.ceil(candidates.length / 1024))
  for (let index = 0; index < candidates.length; index += stride) {
    const point = candidates[index]!
    result.sampleCount++
    const hit = upwardHits(point.x, point.z)
      .filter(
        (intersection) =>
          Math.abs(intersection.point.y - supportHeight!) <= band * 1.5,
      )
      .sort(
        (first, second) =>
          Math.abs(first.point.y - supportHeight!) -
          Math.abs(second.point.y - supportHeight!),
      )[0]
    if (!hit) continue
    const distance = point.y - hit.point.y
    if (result.signedDistance === null || distance < result.signedDistance) {
      result.signedDistance = distance
      result.characterPoint = point.toArray()
      result.seatPoint = hit.point.toArray()
    }
  }
  if (result.signedDistance !== null) {
    result.status =
      result.signedDistance < -tolerance
        ? 'penetrating'
        : result.signedDistance > tolerance
          ? 'separated'
          : 'contact'
  }
  return result
}

export function registerSeatContactCommands(
  registry: AgentCommandRegistry,
  runtime: AgentRuntime,
): void {
  registry.register<{characterId: string; seatId: string}, SeatContact>({
    name: 'geometry.measureSeatContact',
    kind: 'query',
    stateDomain: 'project',
    undoable: 'none',
    inputSchema: {
      type: 'object',
      properties: {characterId: {type: 'string'}, seatId: {type: 'string'}},
      required: ['characterId', 'seatId'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      description:
        'Approximate world-Y gap from hips-weighted skinned vertices to the most widely supported upward-facing height on the chair. Negative values indicate penetration; no_surface is inconclusive. Scene units.',
      properties: {
        status: {
          type: 'string',
          enum: ['separated', 'contact', 'penetrating', 'no_surface'],
        },
        signedDistance: {oneOf: [{type: 'number'}, {type: 'null'}]},
        characterPoint: {
          oneOf: [{type: 'array', items: {type: 'number'}}, {type: 'null'}],
        },
        seatPoint: {
          oneOf: [{type: 'array', items: {type: 'number'}}, {type: 'null'}],
        },
        sampleCount: {type: 'number'},
        candidateCount: {type: 'number'},
        tolerance: {type: 'number'},
      },
      required: [
        'status',
        'signedDistance',
        'characterPoint',
        'seatPoint',
        'sampleCount',
        'candidateCount',
        'tolerance',
      ],
    },
    errorCodes: [
      'API_DISPOSED',
      'INVALID_ARGUMENT',
      'INVALID_ID_KIND',
      'OBJECT_NOT_FOUND',
      'INVALID_STATE',
      'SCENE_UNAVAILABLE',
    ],
    validate: (value) => {
      const args = requireObject(value)
      return {
        characterId: requireString(args, 'characterId'),
        seatId: requireString(args, 'seatId'),
      }
    },
    execute: async ({characterId, seatId}) => {
      runtime.assertActive()
      if (characterId === seatId)
        throw new AgentApiError(
          'INVALID_ARGUMENT',
          '人物和座椅必须是不同的模型',
        )
      const getPlacement = runtime.handlers.getModelPlacement
      if (!getPlacement)
        throw new AgentApiError('SCENE_UNAVAILABLE', '场景未绑定模型实例查询')
      const getModel = (objectId: string) => {
        resolveSceneSheetObject(runtime.sheet, objectId, 'model')
        const {key} = parseSceneObjectId(objectId)
        const placement = getPlacement({key})
        if (!placement)
          throw new AgentApiError(
            'INVALID_STATE',
            `模型实例未挂载: ${objectId}`,
          )
        return placement.instance
      }
      await prepareStaticMeshPicking(getModel(seatId))
      runtime.assertActive()
      return measureSeatContact(getModel(characterId), getModel(seatId))
    },
  })
}
