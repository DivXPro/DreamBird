/*
 * @jest-environment jsdom
 */
import {PerspectiveCamera, Vector3} from 'three'
import {OrbitControls} from 'three-stdlib'
import {beginInteraction, registerShortcuts} from './interaction'
import {
  FREE_ROAM_DEFAULT_SPEED,
  adjustFreeRoamSpeed,
  requestFreeRoamPointerLock,
  startDirectorFreeRoam,
  type DirectorFreeRoamSession,
} from './directorFreeRoam'

type Harness = {
  camera: PerspectiveCamera
  controls: OrbitControls
  canvas: HTMLCanvasElement
  session: DirectorFreeRoamSession
  speedChanges: number[]
  exits: () => number
  cleanup: () => void
}

const keyForCode: Record<string, string> = {
  KeyW: 'w',
  KeyA: 'a',
  KeyS: 's',
  KeyD: 'd',
  KeyQ: 'q',
  KeyE: 'e',
  ShiftLeft: 'Shift',
}

function keyboard(
  type: 'keydown' | 'keyup',
  code: string,
  options: KeyboardEventInit = {},
) {
  const event = new KeyboardEvent(type, {
    code,
    key: keyForCode[code] ?? code,
    bubbles: true,
    cancelable: true,
    ...options,
  })
  window.dispatchEvent(event)
  return event
}

function mouseMove(target: EventTarget, movementX: number, movementY: number) {
  const event = new MouseEvent('mousemove', {
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperties(event, {
    movementX: {value: movementX},
    movementY: {value: movementY},
  })
  target.dispatchEvent(event)
  return event
}

function setup(speed = 4): Harness {
  const canvas = document.createElement('canvas')
  document.body.appendChild(canvas)
  const camera = new PerspectiveCamera(75, 16 / 9, 0.1, 100)
  camera.position.set(0, 1, 5)
  const controls = new OrbitControls(camera, canvas)
  controls.minDistance = 0.1
  controls.target.set(0, 1, 0)
  camera.lookAt(controls.target)
  controls.update()
  const speedChanges: number[] = []
  let exitCount = 0
  const owner = beginInteraction({
    mode: 'object',
    region: 'viewport',
    tool: 'free-roam',
    operators: [],
  })
  if (!owner) throw new Error('free-roam interaction owner was not acquired')
  const session = startDirectorFreeRoam({
    camera,
    canvas,
    controls,
    getSpeed: () => speed,
    onSpeedChange: (next) => speedChanges.push(next),
    onExit: () => {
      exitCount += 1
    },
    invalidate: () => {},
  })
  return {
    camera,
    controls,
    canvas,
    session,
    speedChanges,
    exits: () => exitCount,
    cleanup: () => {
      session.stop()
      owner.end()
      controls.dispose()
      canvas.remove()
    },
  }
}

function installPointerLock() {
  type LockedDocument = Document & {pointerLockElement: Element | null}
  const lockedDocument = document as LockedDocument
  const original = Object.getOwnPropertyDescriptor(
    document,
    'pointerLockElement',
  )
  let locked: Element | null = null
  Object.defineProperty(document, 'pointerLockElement', {
    configurable: true,
    get: () => locked,
  })
  return {
    set(element: Element | null) {
      locked = element
      document.dispatchEvent(new Event('pointerlockchange'))
    },
    restore() {
      if (original)
        Object.defineProperty(document, 'pointerLockElement', original)
      else delete (document as Partial<LockedDocument>).pointerLockElement
    },
  }
}

test('WASD and Q/E move relative to the camera with optional fast movement', () => {
  const harness = setup()
  const {camera, session} = harness
  try {
    keyboard('keydown', 'KeyW')
    expect(session.step(0.1)).toBe(true)
    expect(camera.position.x).toBeCloseTo(0)
    expect(camera.position.y).toBeCloseTo(1)
    expect(camera.position.z).toBeCloseTo(4.6)
    keyboard('keyup', 'KeyW')
    expect(session.step(0.1)).toBe(false)

    keyboard('keydown', 'KeyS')
    session.step(0.1)
    keyboard('keyup', 'KeyS')
    expect(camera.position.z).toBeCloseTo(5)

    keyboard('keydown', 'KeyD')
    session.step(0.1)
    keyboard('keyup', 'KeyD')
    expect(camera.position.x).toBeCloseTo(0.4)

    keyboard('keydown', 'KeyA')
    session.step(0.1)
    keyboard('keyup', 'KeyA')
    expect(camera.position.x).toBeCloseTo(0)

    keyboard('keydown', 'KeyE')
    session.step(0.1)
    keyboard('keyup', 'KeyE')
    expect(camera.position.y).toBeCloseTo(1.4)

    keyboard('keydown', 'KeyQ')
    session.step(0.1)
    keyboard('keyup', 'KeyQ')
    expect(camera.position.y).toBeCloseTo(1)

    const before = camera.position.clone()
    keyboard('keydown', 'KeyW')
    keyboard('keydown', 'KeyD')
    session.step(0.1)
    expect(camera.position.clone().sub(before).length()).toBeCloseTo(0.4)
    keyboard('keyup', 'KeyD')
    keyboard('keyup', 'KeyW')

    const beforeFast = camera.position.clone()
    keyboard('keydown', 'ShiftLeft')
    keyboard('keydown', 'KeyW')
    session.step(0.1)
    expect(camera.position.clone().sub(beforeFast).length()).toBeCloseTo(1.2)
  } finally {
    harness.cleanup()
  }
})

test('mouse look tracks the orbit target and exit preserves the current view', () => {
  const pointerLock = installPointerLock()
  const harness = setup()
  const {camera, controls, canvas, session, cleanup} = harness
  let cleaned = false
  try {
    pointerLock.set(canvas)
    const move = mouseMove(window, 100, 40)
    expect(move.defaultPrevented).toBe(true)
    const direction = camera.getWorldDirection(new Vector3())
    expect(direction.x).toBeGreaterThan(0)
    expect(direction.y).toBeLessThan(0)
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(5)

    const position = camera.position.clone()
    session.stop()
    controls.enabled = true
    controls.update()

    expect(camera.position.distanceTo(position)).toBeLessThan(0.000001)
    expect(
      camera.getWorldDirection(new Vector3()).dot(direction),
    ).toBeGreaterThan(0.999999)

    const stoppedAt = camera.position.clone()
    cleanup()
    cleaned = true
    const ignored = mouseMove(window, 50, 0)
    expect(ignored.defaultPrevented).toBe(false)
    expect(camera.position.distanceTo(stoppedAt)).toBe(0)
  } finally {
    if (!cleaned) cleanup()
    pointerLock.restore()
  }
})

test('unlocked look ignores UI movement and activates inside the canvas', () => {
  const harness = setup()
  const {camera, canvas, session} = harness
  try {
    const before = camera.getWorldDirection(new Vector3())
    const overToolbar = mouseMove(window, 120, 60)
    expect(overToolbar.defaultPrevented).toBe(false)
    const enteringCanvas = mouseMove(canvas, 120, 60)
    expect(enteringCanvas.defaultPrevented).toBe(false)
    expect(camera.getWorldDirection(new Vector3()).dot(before)).toBeGreaterThan(
      0.999999,
    )
    const looking = mouseMove(canvas, 100, 40)
    expect(looking.defaultPrevented).toBe(true)
    const direction = camera.getWorldDirection(new Vector3())
    expect(direction.x).toBeGreaterThan(0)
    expect(direction.y).toBeLessThan(0)
    expect(session.step(0.1)).toBe(false)
    keyboard('keydown', 'KeyW')
    const position = camera.position.clone()
    expect(session.step(Number.NaN)).toBe(false)
    expect(camera.position.distanceTo(position)).toBe(0)
    keyboard('keyup', 'KeyW')
  } finally {
    harness.cleanup()
  }
})

test('blocks editor pointer input while keeping exit controls usable', () => {
  const harness = setup()
  const editorButton = document.createElement('button')
  const hud = document.createElement('div')
  hud.className = 'cs-free-roam-hud'
  const exit = document.createElement('button')
  hud.appendChild(exit)
  const toggle = document.createElement('button')
  toggle.className = 'cs-free-roam-toggle'
  document.body.append(editorButton, hud, toggle)
  try {
    const editorClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    })
    editorButton.dispatchEvent(editorClick)
    expect(editorClick.defaultPrevented).toBe(true)

    const canvasDown = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
    })
    harness.canvas.dispatchEvent(canvasDown)
    expect(canvasDown.defaultPrevented).toBe(true)

    const exitClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    })
    exit.dispatchEvent(exitClick)
    expect(exitClick.defaultPrevented).toBe(false)

    const toggleClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    })
    toggle.dispatchEvent(toggleClick)
    expect(toggleClick.defaultPrevented).toBe(false)
  } finally {
    harness.cleanup()
    editorButton.remove()
    hud.remove()
    toggle.remove()
  }
})

test('wheel changes movement speed without invoking orbit zoom', () => {
  const harness = setup()
  const {camera, canvas, session, speedChanges} = harness
  try {
    const wheel = new Event('wheel', {bubbles: true, cancelable: true})
    Object.defineProperty(wheel, 'deltaY', {value: -100})
    canvas.dispatchEvent(wheel)
    expect(wheel.defaultPrevented).toBe(true)
    expect(speedChanges).toHaveLength(1)
    expect(speedChanges[0]).toBeGreaterThan(4)

    keyboard('keydown', 'KeyW')
    session.step(0.1)
    expect(camera.position.distanceTo(new Vector3(0, 1, 5))).toBeCloseTo(
      speedChanges[0] * 0.1,
    )
    expect(adjustFreeRoamSpeed(2, 0)).toBe(2)
    expect(adjustFreeRoamSpeed(2, 10000)).toBe(0.5)
    expect(adjustFreeRoamSpeed(Number.NaN, -100)).toBe(FREE_ROAM_DEFAULT_SPEED)
  } finally {
    harness.cleanup()
  }
})

test('free roam owns keyboard shortcuts and returns them after exit', () => {
  const harness = setup()
  const viewportEvents: string[] = []
  const globalEvents: string[] = []
  let offViewport = () => {}
  let offGlobal = () => {}
  try {
    offViewport = registerShortcuts('viewport', (event) => {
      viewportEvents.push(event.code)
    })
    offGlobal = registerShortcuts('global', (event) => {
      globalEvents.push(event.code)
    })
    const scale = keyboard('keydown', 'KeyS')
    expect(scale.defaultPrevented).toBe(true)
    expect(viewportEvents).toEqual([])
    expect(globalEvents).toEqual([])

    const space = keyboard('keydown', 'Space')
    expect(space.defaultPrevented).toBe(true)
    expect(viewportEvents).toEqual([])
    expect(globalEvents).toEqual([])

    keyboard('keyup', 'KeyS')
    const commandW = keyboard('keydown', 'KeyW', {metaKey: true})
    expect(commandW.defaultPrevented).toBe(false)
    expect(viewportEvents).toEqual([])
    expect(globalEvents).toEqual([])
    expect(harness.session.step(0.1)).toBe(false)

    harness.cleanup()
    keyboard('keydown', 'KeyS')
    expect(viewportEvents).toContain('KeyS')
    expect(globalEvents).toContain('KeyS')
  } finally {
    offViewport()
    offGlobal()
    harness.cleanup()
  }
})

test('losing pointer lock exits roaming while a failed lock keeps it active', () => {
  const pointerLock = installPointerLock()
  const harness = setup()
  try {
    expect(harness.exits()).toBe(0)
    pointerLock.set(harness.canvas)
    expect(harness.exits()).toBe(0)
    pointerLock.set(null)
    expect(harness.exits()).toBe(1)
  } finally {
    harness.cleanup()
    pointerLock.restore()
  }
})

test('Escape and window blur stop roaming input safely', () => {
  const harness = setup()
  try {
    keyboard('keydown', 'KeyW')
    window.dispatchEvent(new Event('blur'))
    expect(harness.session.step(0.1)).toBe(false)
    expect(harness.camera.position.x).toBeCloseTo(0)
    expect(harness.camera.position.y).toBeCloseTo(1)
    expect(harness.camera.position.z).toBeCloseTo(5)

    const escape = keyboard('keydown', 'Escape')
    expect(escape.defaultPrevented).toBe(true)
    expect(harness.exits()).toBe(1)
  } finally {
    harness.cleanup()
  }
})

test('a pointer lock granted after exit is released', async () => {
  type LockedDocument = Document & {
    pointerLockElement: Element | null
    exitPointerLock?: () => void
  }
  const lockedDocument = document as LockedDocument
  const canvas = document.createElement('canvas')
  document.body.appendChild(canvas)
  const pointerLockDescriptor = Object.getOwnPropertyDescriptor(
    document,
    'pointerLockElement',
  )
  const exitDescriptor = Object.getOwnPropertyDescriptor(
    document,
    'exitPointerLock',
  )
  const requestDescriptor = Object.getOwnPropertyDescriptor(
    canvas,
    'requestPointerLock',
  )
  let locked: Element | null = null
  let exitCalls = 0
  let resolveRequest = () => {}
  Object.defineProperty(document, 'pointerLockElement', {
    configurable: true,
    get: () => locked,
  })
  Object.defineProperty(document, 'exitPointerLock', {
    configurable: true,
    value: () => {
      exitCalls += 1
      locked = null
    },
  })
  Object.defineProperty(canvas, 'requestPointerLock', {
    configurable: true,
    value: () =>
      new Promise<void>((resolve) => {
        resolveRequest = resolve
      }),
  })
  try {
    let active = true
    requestFreeRoamPointerLock(canvas, () => active)
    active = false
    locked = canvas
    resolveRequest()
    await Promise.resolve()
    expect(exitCalls).toBe(1)
  } finally {
    canvas.remove()
    if (pointerLockDescriptor)
      Object.defineProperty(
        document,
        'pointerLockElement',
        pointerLockDescriptor,
      )
    else delete (document as Partial<LockedDocument>).pointerLockElement
    if (exitDescriptor)
      Object.defineProperty(document, 'exitPointerLock', exitDescriptor)
    else delete (lockedDocument as Partial<LockedDocument>).exitPointerLock
    if (requestDescriptor)
      Object.defineProperty(canvas, 'requestPointerLock', requestDescriptor)
    else delete (canvas as Partial<HTMLCanvasElement>).requestPointerLock
  }
})
