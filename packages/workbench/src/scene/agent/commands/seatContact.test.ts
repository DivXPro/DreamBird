import {
  Bone,
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
} from 'three'
import {getProject, types} from '@dreamerbird/core'
import {PLACEMENTS_REGISTRY_KEY} from '../../PlacementManager'
import {enableStaticMeshPicking} from '../../staticMeshPicking'
import {AgentCommandRegistry} from '../registry'
import {createAgentRuntime} from '../runtime'
import {measureSeatContact, registerSeatContactCommands} from './seatContact'

function scene(gap: number) {
  const character = new Group()
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute([-0.1, 0, 0, 0.1, 0, 0, 0, 0, 0.1], 3),
  )
  geometry.setAttribute(
    'skinIndex',
    new Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4),
  )
  geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4),
  )
  const hips = new Bone()
  hips.name = 'mixamorigHips'
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial())
  mesh.add(hips)
  mesh.bind(new Skeleton([hips]))
  mesh.position.y = 1 + gap
  character.add(mesh)
  const seat = new Group()
  seat.add(new Mesh(new BoxGeometry(1, 0.2, 1), new MeshBasicMaterial()))
  seat.position.y = 0.9
  return {character, seat}
}

test('preserves contact measurements on a subdivided seat after picking acceleration', () => {
  const {character, seat} = scene(0.2)
  const surface = seat.children[0] as Mesh
  surface.geometry = new BoxGeometry(1, 0.2, 1, 5, 5, 5)
  const native = measureSeatContact(character, seat)
  enableStaticMeshPicking(seat)
  expect(surface.raycast).not.toBe(Mesh.prototype.raycast)
  expect(measureSeatContact(character, seat)).toEqual(native)
  seat.position.y += 0.2
  expect(measureSeatContact(character, seat).status).toBe('contact')
})

test.each([
  [0.2, 'separated'],
  [0, 'contact'],
  [-0.1, 'penetrating'],
] as const)('reports signed vertical seat gap %s', (gap, status) => {
  const {character, seat} = scene(gap)
  const result = measureSeatContact(character, seat)
  expect(result.status).toBe(status)
  expect(result.signedDistance).toBeCloseTo(gap, 5)
  expect(result.sampleCount).toBeGreaterThan(0)
})

test.each([
  [0.2, 'separated'],
  [0, 'contact'],
  [-0.1, 'penetrating'],
] as const)('ignores a chair back above the seat at gap %s', (gap, status) => {
  const {character, seat} = scene(gap)
  const back = new Mesh(
    new BoxGeometry(0.15, 0.2, 0.3),
    new MeshBasicMaterial(),
  )
  back.position.set(0, 0.6, 0)
  seat.add(back)
  const leg = new Mesh(
    new BoxGeometry(0.12, 0.2, 0.12),
    new MeshBasicMaterial(),
  )
  leg.position.set(0.1, -0.4, 0)
  seat.add(leg)

  const result = measureSeatContact(character, seat)
  expect(result.status).toBe(status)
  expect(result.signedDistance).toBeCloseTo(gap, 5)
  expect(result.seatPoint?.[1]).toBeCloseTo(1, 5)
})

test('does not use the back when no sampled vertex is above the seat', () => {
  const {character, seat} = scene(0.2)
  const back = new Mesh(new BoxGeometry(0.3, 0.2, 0.3), new MeshBasicMaterial())
  back.position.set(1.1, 0.6, 0)
  seat.add(back)
  character.position.x = 1.1
  expect(measureSeatContact(character, seat)).toMatchObject({
    status: 'no_surface',
    signedDistance: null,
  })
})

test('returns no measurement when the seat is outside the sampled area', () => {
  const {character, seat} = scene(0.2)
  seat.position.x = 5
  expect(measureSeatContact(character, seat)).toMatchObject({
    status: 'no_surface',
    signedDistance: null,
  })
})

test('refuses a character without a supported hips skin', () => {
  expect(() => measureSeatContact(new Group(), scene(0).seat)).toThrow()
})

test('measures the current bone deformation', () => {
  const {character, seat} = scene(0.2)
  character.getObjectByName('mixamorigHips')!.position.y = -0.1
  expect(measureSeatContact(character, seat).signedDistance).toBeCloseTo(0.1, 5)
})

test('registered command resolves actual scene IDs and mounted models', async () => {
  const project = getProject('seat-contact-command-test')
  const sheet = project.sheet('Scene')
  const placements = sheet.object(
    PLACEMENTS_REGISTRY_KEY,
    {list: types.string('[]')},
    {hideFromOutline: true},
  )
  placements.initialValue = {
    list: JSON.stringify([{key: 'Person'}, {key: 'Chair'}]),
  }
  const runtime = createAgentRuntime({
    project,
    sheet,
    library: {} as never,
    getWorkbench: () => undefined,
    subscribeHistoric: () => () => {},
  })
  const {character, seat} = scene(0.2)
  runtime.bindHandlers({
    getModelPlacement: ({key}) =>
      key === 'Person'
        ? {entry: {} as never, instance: character}
        : key === 'Chair'
          ? {entry: {} as never, instance: seat}
          : undefined,
  })
  const registry = new AgentCommandRegistry()
  registerSeatContactCommands(registry, runtime)
  const context = {requestId: 'test', signal: new AbortController().signal}
  await expect(
    registry.execute(
      'geometry.measureSeatContact',
      {characterId: 'model:Person', seatId: 'model:Chair'},
      context,
    ),
  ).resolves.toMatchObject({status: 'separated'})
  await expect(
    registry.execute(
      'geometry.measureSeatContact',
      {characterId: 'camera:Person', seatId: 'model:Chair'},
      context,
    ),
  ).rejects.toMatchObject({code: 'INVALID_ID_KIND'})
})
