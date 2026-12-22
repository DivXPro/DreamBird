import {expandTimeline, openTimelineEditor} from './testFixtures/timelineEditor'
import {promisify} from 'node:util'
import {execFile, execFileSync} from 'node:child_process'
import {test, expect, type Page, type Request} from '@playwright/test'
import {writeFileSync, mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import type {SharedEdit} from '../../../packages/workbench/src/scene/collaboration/protocol'
import type * as Protocol from '../../../packages/workbench/src/scene/collaboration/protocol'
const {
  createHeadlessSession,
  createLocalEditBus,
  sharedHttp,
  sharedTargets,
}: typeof Protocol = require('../../../packages/workbench/dist/collaboration.mjs')
const evidence =
  process.env.DREAMBIRD_EVIDENCE_DIR ??
  resolve(__dirname, '../../../docs/verification/samples/p4')
const extrusion =
  'target | meshEdit(' +
  JSON.stringify(JSON.stringify([{op: 'extrude', face: 9, delta: [0, 0, 1]}])) +
  ')'
import type {SharedWorkbench} from '../../../packages/workbench/src/scene/collaboration/sharedUi'
import {sharedRenderer, startBrowserTestHost} from '../devEnv/sharedRenderer'

declare const window: Window & {__shared: SharedWorkbench}

function position(uid: string, x: number, y: number): SharedEdit {
  return {uid, source: 'target | position(' + x + ',' + y + ',0)'}
}

function collaborationRequest(
  request: Request,
): Protocol.SharedRequest | undefined {
  if (!request.url().endsWith('/collaboration') || request.method() !== 'POST')
    return undefined
  if (request.headers()['content-type']?.includes('dreambird.import')) return
  return request.postDataJSON()?.request
}

function isAcquire(request: Request) {
  return collaborationRequest(request)?.kind === 'acquire'
}

async function ready(page: Page, actor: string, locale = 'en') {
  await page.addInitScript((language) => {
    function apply() {
      if (!document.documentElement) return false
      document.documentElement.lang = language
      return true
    }
    if (apply()) return
    const observer = new MutationObserver(() => {
      if (apply()) observer.disconnect()
    })
    observer.observe(document, {childList: true})
  }, locale)
  page.on('pageerror', (error) => console.error(actor, error.message))
  await page.goto('/?collaboration=' + actor)
  await page.waitForFunction(
    () => window.__shared?.viewport().length >= 4,
    undefined,
    {timeout: 35000},
  )
  await page.locator('.cs-first-screen').waitFor({state: 'detached'})
}

async function edit(page: Page, input: SharedEdit, base: number) {
  const result = await page.evaluate(
    ({input, base}) => window.__shared.client.submit([input], base),
    {input, base},
  )
  expect(result).toMatchObject({ok: true, receipt: {base}})
}

async function applied(page: Page, revision: number) {
  await expect
    .poll(() => page.evaluate(() => window.__shared.view().revision))
    .toBe(revision)
}

test('Alice, Bob and two agents share native edits, conditional history, observations and leases', async ({
  browser,
  baseURL,
  request,
}) => {
  // Three isolated scene captures run alongside two live viewports.
  test.setTimeout(3 * 300000)
  const folder = evidence
  mkdirSync(folder, {recursive: true})
  const alice = await browser.newPage({
    baseURL,
    viewport: {width: 1440, height: 900},
  })
  const bob = await browser.newPage({
    baseURL,
    viewport: {width: 1440, height: 900},
  })
  const first = createHeadlessSession({
    transport: sharedHttp(baseURL + '/collaboration', 'agent-a'),
    render: sharedRenderer(browser, baseURL!),
  })
  const second = createHeadlessSession({
    transport: sharedHttp(baseURL + '/collaboration', 'agent-b'),
  })
  const snapshot = async () => {
    const result = await first.refresh()
    if (!result.ok || !result.snapshot) throw Error(JSON.stringify(result))
    return result.snapshot
  }
  const read = (page: Page) =>
    page.evaluate(() =>
      window.__shared.targets().map((target) => target.position),
    )
  try {
    await Promise.all([
      ready(alice, 'alice'),
      ready(bob, 'bob'),
      first.join(),
      second.join(),
    ])
    const start = await snapshot()
    expect(start.revision).toBe(0)
    const initial = sharedTargets(start.state)
    await first.presence(['box-c'], 'position')
    await second.presence(['box-d'], 'position')
    const point = await alice.evaluate(
      () => window.__shared.viewport().find((item) => item.uid === 'box-a')!,
    )
    await alice.mouse.click(point.x, point.y - 10)
    await alice.waitForFunction(
      () =>
        window.__shared
          .view()
          .status?.peers.some((peer) => peer.selection.includes('box-a')),
    )
    await alice.mouse.move(point.x + 123, point.y)
    await alice.mouse.down()
    await alice.mouse.move(point.x + 164, point.y, {steps: 6})
    await alice.waitForFunction(() => window.__shared.view().lease, undefined, {
      timeout: 6000,
    })
    const conflict = await first.pipe({...position('box-a', 2, 1), base: 0})
    expect(conflict).toMatchObject({ok: false, code: 'LOCKED'})
    const peers = await first.inspect()
    if (!peers.ok || !peers.status) throw Error('Missing online participants')
    expect(peers.status.peers.map((peer) => peer.id).sort()).toEqual([
      'agent-a',
      'agent-b',
      'alice',
      'bob',
    ])
    expect(
      peers.status.peers.find((peer) => peer.id === 'alice'),
    ).toMatchObject({action: 'position', selection: ['box-a']})
    const [left, right] = await Promise.all([
      first.pipe({...position('box-c', 0.75, 1.8), base: 0}),
      second.pipe({...position('box-d', 2.25, 1.4), base: 0}),
      edit(bob, position('box-b', -0.75, 1.2), 0),
    ])
    expect(left.ok && right.ok).toBe(true)
    await applied(alice, 3)
    expect(await alice.evaluate(() => window.__shared.view().editing)).toBe(
      true,
    )
    const panel = bob.locator('.cs-shared')
    await panel
      .getByRole('button', {name: 'Collaborators'})
      .click({timeout: 15000})
    const alicePeer = panel
      .locator('[data-shared-peer]')
      .filter({hasText: 'alice'})
    await expect(alicePeer).toContainText('Move · Box A')
    const marker = bob
      .locator('[data-shared-selection="box-a"] span')
      .filter({hasText: 'alice'})
    await expect(marker).toBeVisible()
    await expect(marker.getByLabel('Occupied')).toBeVisible()
    expect(await marker.evaluate((node) => node.style.borderColor)).toBe(
      await alicePeer.evaluate((node) => node.style.borderColor),
    )
    const toggle = panel.getByRole('button', {name: 'Show remote selections'})
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(marker).toHaveCount(0)
    await toggle.click()
    await expect(marker).toBeVisible()
    await bob.screenshot({path: resolve(folder, 'participants.png')})
    await alice.mouse.up()
    await applied(alice, 4)
    await applied(bob, 4)
    await expect(marker.getByLabel('Occupied')).toHaveCount(0)
    const joint = await snapshot()
    const positions = sharedTargets(joint.state).map(
      (target) => target.position,
    )
    expect(positions[0]).not.toEqual(initial[0].position)
    expect(positions.slice(1, 4)).toEqual([
      [-0.75, 1.2, 0],
      [0.75, 1.8, 0],
      [2.25, 1.4, 0],
    ])
    for (const page of [alice, bob]) {
      expect(await read(page)).toEqual(positions)
      await expect
        .poll(() =>
          page.evaluate(() =>
            window.__shared
              .viewport()
              .slice(0, 4)
              .map((point) => point.position),
          ),
        )
        .toEqual(positions.slice(0, 4))
    }
    await alice.screenshot({path: resolve(folder, 'joint.png')})
    await alice.keyboard.press('Control+z')
    await applied(bob, 5)
    expect((await read(bob)).slice(0, 4)).toEqual([
      initial[0].position,
      ...positions.slice(1, 4),
    ])
    await applied(alice, 5)
    await alice.keyboard.press('Control+Shift+z')
    await applied(bob, 6)
    expect(await read(bob)).toEqual(positions)
    await edit(bob, position('box-a', -2, 1.8), 6)
    await applied(alice, 7)
    await alice.keyboard.press('Control+z')
    await expect(alice.locator('.cs-shared [role="status"]')).toHaveText(
      'Scene changed',
    )
    expect((await snapshot()).revision).toBe(7)
    const preflight = await first.preflight(
      [{uid: 'panel', source: extrusion}],
      7,
    )
    expect(preflight).toMatchObject({
      ok: true,
      scope: {writes: expect.arrayContaining(['mesh:panels'])},
    })
    await first.presence([], '')
    const occupied = await first.begin([{uid: 'panel', source: extrusion}], 7)
    expect(occupied).toMatchObject({
      ok: true,
      lease: {targets: expect.arrayContaining(['panel', 'panelcopy'])},
    })
    await expect(bob.locator('[data-shared-selection="panel"]')).toContainText(
      'agent-a',
    )
    await expect(
      bob.locator('[data-shared-selection="panelcopy"]'),
    ).toContainText('agent-a')
    await expect(
      panel.locator('[data-shared-peer]').filter({hasText: 'agent-a'}),
    ).toContainText(/meshEdit.*Panel/)
    expect((await first.cancel()).ok).toBe(true)
    await expect(bob.locator('[data-shared-selection="panel"]')).toHaveCount(0)
    expect((await snapshot()).revision).toBe(7)
    const commands = [
      edit(alice, {uid: 'panel', source: extrusion}, 7),
      edit(
        bob,
        {uid: 'actor', source: 'target | fk("mixamorigHead", [0,0,0.6,0.8])'},
        7,
      ),
      first.pipe({
        uid: 'film',
        source: 'target | move_strip("slide","main",start=2)',
        base: 7,
      }),
    ]
    const complex = await Promise.all(commands)
    expect(complex[2]).toMatchObject({ok: true})
    await applied(alice, 10)
    await applied(bob, 10)
    await expect(alice.getByRole('button', {name: 'Undo my edit'})).toHaveCount(
      0,
    )
    await alice.keyboard.press('Control+z')
    await applied(bob, 11)
    await applied(alice, 11)
    await alice.keyboard.press('Control+Shift+z')
    await applied(bob, 12)
    await applied(alice, 12)
    const record = await snapshot()
    for (const key of ['mesh:panels', 'pose:actor', 'clip:["film","slide"]'])
      expect(record.versions[key]?.revision).toBeGreaterThan(7)
    for (const page of [alice, bob]) {
      const props = await page.evaluate(
        () =>
          (window.__shared.studio.getCommittedSceneState() as any).sheetsById
            .Scene.staticOverrides.byObject,
      )
      const authoritative = (record.state as any).sheetsById.Scene
        .staticOverrides.byObject
      for (const key of ['Panel', 'PanelCopy', 'Actor', 'Film'])
        expect(props[key]).toEqual(authoritative[key])
      expect(props.Panel.modelingDocument).toEqual(
        props.PanelCopy.modelingDocument,
      )
    }
    const started = Date.now()
    const observed = await first.observe({command: 'object model:Box C'})
    if (!observed.ok || !observed.image) throw Error(JSON.stringify(observed))
    console.log('render ms', Date.now() - started)
    const image = Buffer.from(observed.image)
    expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([
      1024, 1024,
    ])
    writeFileSync(resolve(folder, 'agent.png'), observed.image)
    expect(
      (
        await first.pipe({
          ...position('box-c', 1, 0.8),
          base: observed.revision,
        })
      ).ok,
    ).toBe(true)
    await applied(bob, 13)
    await edit(bob, position('box-c', 1, 1.5), 13)
    const stale = await first.pipe({
      ...position('box-c', 1, 1),
      base: observed.revision,
    })
    expect(stale).toMatchObject({ok: false, code: 'CONFLICT'})
    const fresh = await first.observe({
      command: 'angle 45 25 model:Box C',
      quality: 'high',
    })
    expect(fresh).toMatchObject({ok: true, revision: 14})
    if (!fresh.ok || !fresh.image) throw Error('Missing renewed observation')
    expect(Buffer.from(fresh.image).readUInt32BE(16)).toBe(768)
    const layout = await second.refresh()
    expect(layout.ok).toBe(true)
    const floor = await first.observe({command: 'scene', quality: 'draft'})
    if (!floor.ok || !floor.image) throw Error('Missing scene observation')
    expect(floor.revision).toBe(14)
    expect(Buffer.from(floor.image).readUInt32BE(16)).toBeGreaterThan(256)
    writeFileSync(resolve(folder, 'layout.png'), floor.image)
    expect((await snapshot()).revision).toBe(14)
    const leaseRequest = alice.waitForRequest(isAcquire)
    const acquired = await alice.evaluate(
      async (input) => {
        const client = window.__shared.client
        return client.begin([input], 14)
      },
      position('box-a', -2, 2),
    )
    if (!acquired.ok || !acquired.lease) throw Error(JSON.stringify(acquired))
    const browserSession = (await leaseRequest).headers()['x-scene-client']
    expect(browserSession).toBeTruthy()
    const lateCommit = {
      kind: 'commit' as const,
      id: acquired.lease.id,
      fence: acquired.lease.fence,
      requestId: crypto.randomUUID(),
    }
    const separateSession = await sharedHttp(
      baseURL + '/collaboration',
      'alice',
    ).send(lateCommit)
    expect(separateSession).toMatchObject({ok: false, code: 'DENIED'})
    await alice.context().setOffline(true)
    await expect
      .poll(
        async () => {
          const result = await second.inspect()
          return result.ok && result.status?.leases.length
        },
        {timeout: 16000},
      )
      .toBe(0)
    await edit(bob, position('box-a', -2, 1), 14)
    await alice.context().setOffline(false)
    const sameSession = await alice.evaluate(
      async ({clientKey, request}) => {
        const response = await fetch('/collaboration', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer alice',
            'X-Scene-Client': clientKey,
          },
          body: JSON.stringify({protocol: 4, request}),
        })
        return response.json()
      },
      {clientKey: browserSession, request: lateCommit},
    )
    expect(sameSession).toMatchObject({ok: false, code: 'EXPIRED'})
    await applied(alice, 15)
    await applied(bob, 15)
    const last = await snapshot()
    expect(last.revision).toBe(15)
    expect((await read(alice))[0]).toEqual([-2, 1, 0])
    expect(await read(alice)).toEqual(await read(bob))
    await second.refresh()
    expect(second.view().snapshot).toEqual(last)
    const audit = await (await request.get('/collaboration/audit')).json()
    expect(audit).toHaveLength(15)
    expect(new Set(audit.map((row: any) => row.requestId)).size).toBe(15)
    expect(audit[4].linked).toBe(audit[3].requestId)
    expect(audit[4].linkedRevision).toBe(4)
    expect(audit[3]).toMatchObject({
      actor: {id: 'alice', type: 'human'},
      revision: 4,
    })
    expect(audit[12]).toMatchObject({
      from: 'alice',
      actor: {id: 'agent-a', type: 'agent'},
      writes: ['transform:box-c'],
    })
  } finally {
    await Promise.all([
      alice.close(),
      bob.close(),
      first.close(),
      second.close(),
    ])
  }
})

test('local Workbench keeps edits offline across cancellation, undo and reload', async ({
  page,
}) => {
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/collaboration')) requests.push(request.url())
  })
  await page.setViewportSize({width: 1440, height: 900})
  await ready(page, 'local')
  const point = await page.evaluate(
    () => window.__shared.viewport().find((item) => item.uid === 'box-a')!,
  )
  await page.mouse.click(point.x - 40, point.y - 60)
  expect(await page.evaluate(() => window.__shared.select('box-a'))).toBe(true)
  const read = () =>
    page.evaluate(
      () =>
        window.__shared.targets().find((target) => target.uid === 'box-a')!
          .position,
    )
  const initial = await read()
  const grab = async (key: string) => {
    await page.mouse.move(point.x, point.y)
    await page.keyboard.press('g')
    await page.mouse.move(point.x + 32, point.y, {steps: 4})
    await page.waitForFunction(() => window.__shared.view().editing)
    await page.keyboard.press(key)
    await page.waitForFunction(() => !window.__shared.view().editing)
  }
  await page.context().setOffline(true)
  await grab('Escape')
  await applied(page, 0)
  expect(await read()).toEqual(initial)
  await grab('Enter')
  await applied(page, 1)
  const moved = await read()
  expect(moved).not.toEqual(initial)
  await page.keyboard.press('Control+z')
  await applied(page, 2)
  expect(await read()).toEqual(initial)
  await page.keyboard.press('Control+Shift+z')
  await applied(page, 3)
  expect(await read()).toEqual(moved)
  await page.context().setOffline(false)
  await page.reload()
  await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
  await applied(page, 3)
  expect(await read()).toEqual(moved)
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__shared.viewport().find((item) => item.uid === 'box-a')
            ?.position,
      ),
    )
    .toEqual(moved)
  expect(requests).toEqual([])
})

test('native modeling converts and restores the same mesh locally and on the shared host', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  const documents: string[] = []
  for (const actor of ['local', 'alice']) {
    await ready(page, actor)
    const document = () =>
      page.evaluate(() => {
        const state =
          window.__shared.studio.getCommittedSceneState() as unknown as {
            sheetsById: {
              Scene: {
                staticOverrides: {
                  byObject: Record<string, {modelingDocument: string}>
                }
              }
            }
          }
        return state.sheetsById.Scene.staticOverrides.byObject['Box A']
          .modelingDocument
      })
    const before = await document()
    const revision = await page.evaluate(() => window.__shared.view().revision)
    const run = async (name: string) => {
      expect(await page.evaluate(() => window.__shared.select('box-a'))).toBe(
        true,
      )
      await page.locator('[data-tool-menu="modeling"]').click({timeout: 8000})
      await page
        .locator(
          '[data-tool-menu-content="modeling"] [data-command="mesh.convert"]',
        )
        .click({timeout: 8000})
      await page.getByRole('button', {name, exact: true}).click({timeout: 8000})
    }
    await run('Convert to editable mesh')
    await applied(page, revision + 1)
    documents.push(await document())
    expect(documents.at(-1)).toContain('editableSource')
    await run('Restore original modifier stack')
    await applied(page, revision + 2)
    expect(await document()).toEqual(before)
  }
  expect(documents[0]).toEqual(documents[1])
})

test('native cancellation, interrupted submission, draft reconciliation and narrow layout', async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({
    baseURL,
    viewport: {width: 1440, height: 900},
  })
  const host = await startBrowserTestHost('reconnect')
  let disconnected = false
  try {
    await page.route('**/collaboration', async (route) => {
      if (disconnected) return route.abort('internetdisconnected')
      await route.fulfill({response: await route.fetch({url: host.url})})
    })
    await ready(page, 'alice', 'zh-CN')
    const {revision, point} = await page.evaluate(() => ({
      revision: window.__shared.view().revision,
      point: window.__shared.viewport().find((item) => item.uid === 'box-a')!,
    }))
    await page.mouse.click(point.x - 40, point.y - 60)
    await page.evaluate(() => window.__shared.select('box-a'))
    const grab = async () => {
      await page.mouse.move(point.x, point.y)
      await page.keyboard.press('g')
      await page.mouse.move(point.x + 22, point.y, {steps: 3})
      await page.waitForFunction(() => window.__shared.view().lease)
    }
    await grab()
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => !window.__shared.view().lease && !window.__shared.view().editing,
    )
    expect(await page.evaluate(() => window.__shared.view().revision)).toBe(
      revision,
    )
    await grab()
    disconnected = true
    await page.context().setOffline(true)
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => {
      const view = window.__shared.view()
      return view.pending && view.drafts.length && !view.editing
    })
    const pending = await page.evaluate(() => window.__shared.view().pending)
    expect(
      await page.evaluate(() => window.__shared.view().draft?.requestId),
    ).toBe(pending)
    await expect(page.locator('.cs-shared [role="status"]')).toHaveText(
      '等待确认',
    )
    await page.getByRole('button', {name: '未提交草稿'}).click({timeout: 15000})
    await expect(page.locator('.cs-shared-details')).toContainText(pending!)
    await page.setViewportSize({width: 420, height: 760})
    await expect(page.getByRole('button', {name: '协作者'})).toBeVisible()
    await expect(page.getByRole('button', {name: '核对提交'})).toBeVisible()
    await expect(page.locator('[data-shared-peer]').first()).toContainText(
      'alice · 我',
    )
    await page.screenshot({
      path: resolve(evidence, 'narrow.png'),
    })
    await page.context().setOffline(false)
    disconnected = false
    await applied(page, revision + 1)
    await page.waitForFunction(() => {
      const view = window.__shared.view()
      return !view.pending && !view.drafts.length && !view.error
    })
    expect(
      await page.evaluate(
        () => window.__shared.client.view().receipt?.requestId,
      ),
    ).toBe(pending)
  } finally {
    await page.close()
    await host.close()
  }
})

test('a disconnected native preview cannot overwrite a takeover and the draft can be discarded', async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({
    baseURL,
    viewport: {width: 1440, height: 900},
  })
  const other = createHeadlessSession({
    transport: sharedHttp(baseURL + '/collaboration', 'bob'),
  })
  try {
    await ready(page, 'alice')
    expect((await other.join()).ok).toBe(true)
    const {revision, point} = await page.evaluate(() => ({
      revision: window.__shared.view().revision,
      point: window.__shared.viewport().find((item) => item.uid === 'box-b')!,
    }))
    await page.mouse.click(point.x - 40, point.y - 60)
    await page.evaluate(() => window.__shared.select('box-b'))
    await page.mouse.move(point.x, point.y)
    await page.keyboard.press('g')
    await page.mouse.move(point.x + 32, point.y, {steps: 3})
    await page.waitForFunction(() => window.__shared.view().lease)
    await page.context().setOffline(true)
    await expect(page.locator('.cs-shared [role="status"]')).toHaveText(
      'Offline',
    )
    await expect
      .poll(
        async () => {
          const status = await other.inspect()
          return status.ok && status.status?.leases.length
        },
        {timeout: 16000},
      )
      .toBe(0)
    const changed = await other.pipe({
      ...position('box-b', -0.25, 1.6),
      base: revision,
    })
    expect(changed).toMatchObject({ok: true})
    await page.context().setOffline(false)
    await applied(page, revision + 1)
    await page.waitForFunction(() => {
      const view = window.__shared.view()
      return !view.editing && view.drafts.length && !view.lease
    })
    expect(
      await page.evaluate(
        () =>
          window.__shared.targets().find((item) => item.uid === 'box-b')
            ?.position,
      ),
    ).toEqual([-0.25, 1.6, 0])
    const retry = page.locator('[data-shared-action="retry-draft"]')
    const discard = page.locator('[data-shared-action="discard-draft"]')
    if (!(await retry.isVisible()))
      await page.locator('[data-shared-action="draft"]').click()
    await expect(discard).toBeVisible()
    if (await retry.isEnabled()) {
      await retry.click()
      await expect
        .poll(() => page.evaluate(() => window.__shared.view().drafts[0]?.code))
        .toBe('CONFLICT')
    }
    await expect(retry).toBeDisabled()
    await page.screenshot({
      path: resolve(evidence, 'takeover.png'),
    })
    const next = await page.evaluate(
      () => window.__shared.viewport().find((item) => item.uid === 'box-d')!,
    )
    expect(await page.evaluate(() => window.__shared.select('box-d'))).toBe(
      true,
    )
    await page.waitForFunction(
      () => {
        const {online, editing, lease, pending, status} = window.__shared.view()
        const self = status?.peers.find((p) => p.session === status.self)
        return (
          online &&
          !editing &&
          !lease &&
          !pending &&
          self?.selection.length === 1 &&
          self.selection[0] === 'box-d'
        )
      },
      undefined,
      {timeout: 15000},
    )
    // Allow the selected object's gizmo to install its keyboard handlers.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    await page.mouse.move(next.x, next.y)
    await page.keyboard.press('g')
    await page.mouse.move(next.x + 40, next.y, {steps: 3})
    await page.waitForFunction(
      () => window.__shared.view().lease?.targets.includes('box-d'),
      undefined,
      {timeout: 15000},
    )
    await page.keyboard.press('Enter')
    await applied(page, revision + 2)
    await expect(discard).toBeVisible()
    await discard.click()
    await page.waitForFunction(() => !window.__shared.view().drafts.length)
    const final = await other.observe()
    expect(final).toMatchObject({ok: true, revision: revision + 2})
    const previousSession = await page.evaluate(
      () => window.__shared.view().status?.self,
    )
    expect(previousSession).toBeTruthy()
    const beforeExit = await other.inspect()
    expect(
      beforeExit.ok &&
        beforeExit.status?.peers.some(
          (peer) => peer.session === previousSession,
        ),
    ).toBe(true)
    await page.reload({waitUntil: 'commit'})
    await expect
      .poll(
        async () => {
          const result = await other.inspect()
          return (
            result.ok &&
            result.status?.peers.every(
              (peer) => peer.session !== previousSession,
            )
          )
        },
        {timeout: 2500},
      )
      .toBe(true)
  } finally {
    await page.close()
    await other.close()
  }
})

test('wall openings and occluded props appear in versioned room observations', async ({
  browser,
  baseURL,
}, testInfo) => {
  const host = await startBrowserTestHost('room')
  const agent = createHeadlessSession({
    transport: sharedHttp(host.url, 'agent-a'),
    render: sharedRenderer(browser, baseURL!),
  })
  const human = createHeadlessSession({
    transport: sharedHttp(host.url, 'alice'),
  })
  const page = await browser.newPage({baseURL})
  try {
    expect((await agent.join()).ok).toBe(true)
    expect((await human.join()).ok).toBe(true)
    const observations = await Promise.all(
      ['floorplan', 'structure', 'interior'].map(async (command) => {
        const result = await agent.observe({
          command,
          quality: command === 'structure' ? 'standard' : 'draft',
        })
        if (!result.ok || !result.image) throw new Error(JSON.stringify(result))
        const png = Buffer.from(result.image)
        expect(png.subarray(0, 8)).toEqual(
          Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        )
        expect(result.revision).toBe(0)
        await testInfo.attach(command, {body: png, contentType: 'image/png'})
        return {
          result,
          png,
          dimensions: [png.readUInt32BE(16), png.readUInt32BE(20)],
        }
      }),
    )
    const [cut, structure, inside] = observations
    expect(cut.dimensions).toEqual([256, 256])
    expect(structure.dimensions).toEqual([2048, 1024])
    expect(inside.dimensions).toEqual([768, 512])
    const humanWrite = await human.pipe({
      ...position('seat', 2.2, 0),
      base: cut.result.revision,
    })
    expect(humanWrite).toMatchObject({ok: true, receipt: {revision: 1}})
    const failed = await agent.pipe({
      ...position('seat', 1.8, 0),
      base: cut.result.revision,
    })
    expect(failed).toMatchObject({ok: false, code: 'CONFLICT'})
    const fresh = await agent.observe({
      command: 'angle 45 25 model:Seat',
      quality: 'high',
    })
    if (!fresh.ok || !fresh.image) throw new Error(JSON.stringify(fresh))
    const png = Buffer.from(fresh.image)
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([768, 768])
    expect(fresh.revision).toBe(1)
    expect(fresh.incarnation).toBe(cut.result.incarnation)
    expect(fresh.targets.find(({uid}) => uid === 'seat')?.position).toEqual([
      2.2, 0, 0,
    ])
    await page.setContent('<html lang="en"></html>')
    const features = await page.evaluate(
      async (data) => {
        const decoded = await Promise.all(
          data.map(async (png) => {
            const image = new Image()
            image.src = 'data:image/png;base64,' + png
            await image.decode()
            const canvas = document.createElement('canvas')
            canvas.width = image.width
            canvas.height = image.height
            const context = canvas.getContext('2d')!
            context.drawImage(image, 0, 0)
            return context
          }),
        )
        const red = (
          context: CanvasRenderingContext2D,
          x: number,
          y: number,
          width: number,
          height: number,
        ) => {
          const pixels = context.getImageData(x, y, width, height).data
          let count = 0
          for (let i = 0; i < pixels.length; i += 4) {
            if (
              pixels[i] > pixels[i + 1] * 1.55 &&
              pixels[i] > pixels[i + 2] * 1.55
            )
              count++
          }
          return count
        }
        function wallColor(x: number, y: number) {
          const data = decoded[0].getImageData(x, y, 12, 9).data
          let count = 0
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 2] > data[i] + 6) count++
          }
          return count
        }
        function wallSurface(x: number) {
          const front = decoded[1]
          const background = front.getImageData(1040, 64, 1, 1).data
          const pixels = front.getImageData(x, 205, 96, 105).data
          let count = 0
          for (let i = 0; i < pixels.length; i += 4) {
            const distance =
              Math.abs(pixels[i] - background[0]) +
              Math.abs(pixels[i + 1] - background[1]) +
              Math.abs(pixels[i + 2] - background[2])
            if (distance > 24) count++
          }
          return count
        }
        return {
          opening: wallColor(122, 204),
          planWalls: [wallColor(75, 204), wallColor(169, 204)],
          planProp: red(decoded[0], 15, 20, 225, 220),
          facadeWalls: [wallSurface(1100), wallSurface(1360)],
          exteriorProp: red(decoded[1], 1024, 20, 512, 492),
          eyeProps: [
            red(decoded[2], 256, 20, 256, 236),
            red(decoded[2], 512, 20, 256, 236),
          ],
          angleProp: red(decoded[3], 192, 192, 384, 384),
        }
      },
      [...observations.map(({png}) => png), png].map((value) =>
        value.toString('base64'),
      ),
    )
    expect(features.opening).toBe(0)
    for (const count of features.planWalls) expect(count).toBeGreaterThan(4)
    for (const count of features.facadeWalls)
      expect(count).toBeGreaterThan((96 * 105) / 2)
    expect(features.planProp).toBeGreaterThan(256)
    expect(features.exteriorProp).toBe(0)
    for (const count of features.eyeProps) expect(count).toBeGreaterThan(60)
    expect(features.angleProp).toBeGreaterThan(768)
    const folder = evidence
    for (const [index, mode] of [
      'floorplan',
      'structure',
      'interior',
    ].entries())
      writeFileSync(
        resolve(folder, 'room-' + mode + '.png'),
        observations[index].result.image!,
      )
    writeFileSync(resolve(folder, 'room-seat.png'), fresh.image)
  } finally {
    await Promise.all([page.close(), agent.close(), human.close()])
    await host.close()
  }
})

test('native previews surface busy, expired and revoked resources', async ({
  browser,
  baseURL,
}) => {
  const host = await startBrowserTestHost('boxes')
  const page = await browser.newPage({
    baseURL,
    viewport: {width: 1440, height: 900},
  })
  const other = createHeadlessSession({transport: sharedHttp(host.url, 'bob')})
  try {
    await page.route('**/collaboration', async (route) => {
      const response = await route.fetch({url: host.url})
      await route.fulfill({response})
    })
    await ready(page, 'alice')
    expect((await other.join()).ok).toBe(true)
    const status = page.locator('.cs-shared [role="status"]')
    const point = await page.evaluate(
      () => window.__shared.viewport().find(({uid}) => uid === 'box-a')!,
    )
    async function grab() {
      await page.mouse.click(point.x - 40, point.y - 60)
      await page.evaluate(() => window.__shared.select('box-a'))
      await page.mouse.move(point.x, point.y)
      await page.keyboard.press('g')
    }
    await page.keyboard.press('Control+Shift+z')
    await expect(status).toHaveText('History boundary')
    expect(await other.begin([position('box-a', -2, 1.5)], 0)).toMatchObject({
      ok: true,
    })
    await grab()
    await expect(status).toHaveText('Resource busy')
    expect((await other.cancel()).ok).toBe(true)
    await grab()
    await page.mouse.move(point.x + 24, point.y, {steps: 3})
    await expect(status).toHaveText('Editing')
    await host.control('expire')
    await expect(status).toHaveText('Lease expired')
    await page
      .getByRole('button', {name: 'Unsaved draft'})
      .click({timeout: 15000})
    await expect(
      page.getByRole('button', {name: 'Discard draft'}),
    ).toBeVisible()
    await page
      .getByRole('button', {name: 'Discard draft'})
      .click({timeout: 15000})
    await grab()
    await expect(status).toHaveText('Editing')
    await host.control('revoke')
    await expect(status).toHaveText('Access denied')
    await expect(page.getByRole('button', {name: 'Undo my edit'})).toHaveCount(
      0,
    )
    await expect(
      page.getByRole('button', {name: 'Collaborators'}),
    ).toBeEnabled()
    expect(await other.observe()).toMatchObject({ok: true, revision: 0})
  } finally {
    await Promise.all([page.close(), other.close()])
    await host.close()
  }
})

test('a lost commit reply remains recoverable after connectivity returns', async ({
  browser,
  baseURL,
}) => {
  const host = await startBrowserTestHost('boxes')
  const page = await browser.newPage({
    baseURL,
    viewport: {width: 1440, height: 900},
  })
  const observer = createHeadlessSession({
    transport: sharedHttp(host.url, 'bob'),
  })
  const commits: string[] = []
  const lookups: string[] = []
  try {
    await page.route('**/collaboration', async (route) => {
      const request = collaborationRequest(route.request())
      const response = await route.fetch({url: host.url})
      if (request?.kind === 'receipt') lookups.push(request.requestId)
      if (request?.kind === 'commit') {
        commits.push(request.requestId)
        if (commits.length === 1) {
          expect(await response.json()).toMatchObject({
            ok: true,
            receipt: {requestId: request.requestId},
          })
          await route.abort('connectionreset')
          return
        }
      }
      await route.fulfill({response})
    })
    await ready(page, 'alice')
    expect(await observer.join()).toMatchObject({ok: true})
    const point = await page.evaluate(
      () => window.__shared.viewport().find(({uid}) => uid === 'box-a')!,
    )
    await page.mouse.click(point.x - 40, point.y - 60)
    await page.evaluate(() => window.__shared.select('box-a'))
    await page.mouse.move(point.x, point.y)
    await page.keyboard.press('g')
    await page.mouse.move(point.x + 35, point.y, {steps: 3})
    await page.waitForFunction(() => window.__shared.view().lease)
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => {
      const view = window.__shared.view()
      return view.pending && view.online && !view.error && !view.editing
    })
    const pending = await page.evaluate(() => window.__shared.view().pending)
    expect(commits).toEqual([pending])
    expect(lookups).toEqual([])
    await expect(page.locator('.cs-shared [role="status"]')).toHaveText(
      'Awaiting confirmation',
    )
    await page.getByRole('button', {name: 'Check submission'}).click()
    await page.waitForFunction(() => {
      const view = window.__shared.view()
      return !view.pending && !view.lease && !view.error && !view.drafts.length
    })
    expect(lookups).toEqual([pending])
    expect(commits).toEqual([pending])
    expect(await observer.observe()).toMatchObject({ok: true, revision: 1})
    await expect(page.getByRole('button', {name: 'Undo my edit'})).toHaveCount(
      0,
    )
  } finally {
    await Promise.all([page.close(), observer.close()])
    await host.close()
  }
})

test('an expired old renewal leaves a new preview active and cancellation releases its delayed lease', async ({
  browser,
  baseURL,
}) => {
  const host = await startBrowserTestHost('boxes')
  const page = await browser.newPage({
    baseURL,
    viewport: {width: 1440, height: 900},
  })
  const observer = createHeadlessSession({
    transport: sharedHttp(host.url, 'bob'),
  })
  const oldRenew = Promise.withResolvers<void>()
  const sendRenew = Promise.withResolvers<void>()
  const deliveredRenew = Promise.withResolvers<void>()
  const newLease = Promise.withResolvers<void>()
  const deliverNew = Promise.withResolvers<void>()
  let acquires = 0
  let heldRenewal = false
  try {
    await page.route('**/collaboration', async (route) => {
      const request = collaborationRequest(route.request())
      if (request?.kind === 'renew' && !heldRenewal) {
        heldRenewal = true
        oldRenew.resolve()
        await sendRenew.promise
        const response = await route.fetch({url: host.url})
        expect(await response.json()).toMatchObject({
          ok: false,
          code: 'EXPIRED',
        })
        await route.fulfill({response})
        deliveredRenew.resolve()
        return
      }
      const response = await route.fetch({url: host.url})
      if (request?.kind === 'acquire' && ++acquires === 2) {
        expect(await response.json()).toMatchObject({ok: true})
        newLease.resolve()
        await deliverNew.promise
      }
      await route.fulfill({response})
    })
    await ready(page, 'alice')
    expect(await observer.join()).toMatchObject({ok: true})
    const point = await page.evaluate(
      () => window.__shared.viewport().find(({uid}) => uid === 'box-a')!,
    )
    await page.mouse.click(point.x - 40, point.y - 60)
    await page.evaluate(() => window.__shared.select('box-a'))
    await page.mouse.move(point.x, point.y)
    await page.keyboard.press('g')
    await page.waitForFunction(() => window.__shared.view().lease)
    await oldRenew.promise
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !window.__shared.view().lease)
    await page.keyboard.press('g')
    await newLease.promise
    const old = page.waitForResponse(
      (response) => collaborationRequest(response.request())?.kind === 'renew',
    )
    sendRenew.resolve()
    await deliveredRenew.promise
    await (await old).finished()
    await expect(page.locator('.cs-shared [role="status"]')).toHaveText(
      'Requesting access',
    )
    expect(await observer.inspect()).toMatchObject({
      ok: true,
      status: {leases: [{targets: ['box-a']}]},
    })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !window.__shared.view().editing)
    deliverNew.resolve()
    await expect
      .poll(async () => {
        const result = await observer.inspect()
        return result.ok && result.status?.leases.length
      })
      .toBe(0)
    await page.waitForFunction(() => !window.__shared.view().lease)
    await page.keyboard.press('g')
    await page.waitForFunction(() => window.__shared.view().lease)
    await page.keyboard.press('Escape')
  } finally {
    sendRenew.resolve()
    deliverNew.resolve()
    await Promise.all([page.close(), observer.close()])
    await host.close()
  }
})

test('shared native FK cancels previews and submits after exiting pose mode', async ({
  browser,
  baseURL,
}) => {
  const options = {baseURL, viewport: {width: 1440, height: 900}}
  const alice = await browser.newPage(options)
  const bob = await browser.newPage(options)
  let releaseAcquire = () => {}
  const delayedAcquire = new Promise<void>((resolve) => {
    releaseAcquire = resolve
  })
  const readPose = (page: Page) =>
    page.evaluate(
      () =>
        (
          window.__shared.studio.getCommittedSceneState() as unknown as {
            sheetsById: {
              Scene: {staticOverrides: {byObject: {Actor: {pose: string}}}}
            }
          }
        ).sheetsById.Scene.staticOverrides.byObject.Actor.pose,
    )
  try {
    await Promise.all([ready(alice, 'alice'), ready(bob, 'bob')])
    const revision = await alice.evaluate(() => window.__shared.view().revision)
    const initial = await readPose(alice)
    expect(await alice.evaluate(() => window.__shared.select('actor'))).toBe(
      true,
    )
    await expect(
      alice.locator('.cs-toolbar-pose-modes').getByRole('button', {
        name: 'Local',
        exact: true,
      }),
    ).toBeEnabled()
    await alice.getByRole('button', {name: 'Forward kinematics (FK)'}).click()
    await expect(
      alice.getByRole('button', {name: 'Exit pose mode'}),
    ).toBeVisible()
    await alice.waitForFunction(() => !!(window as any).__poseDebug?.ctl)
    await alice.evaluate(() => (window as any).__poseDebug.ctl.select('head'))
    const rotate = async (key: 'Enter' | 'Escape') => {
      for (const press of ['r', 'x', '2', '0', key])
        await alice.keyboard.press(press)
    }
    await rotate('Escape')
    await applied(alice, revision)
    await applied(bob, revision)
    expect(await readPose(alice)).toBe(initial)
    await alice.route('**/collaboration', async (route) => {
      if (isAcquire(route.request())) await delayedAcquire
      await route.continue()
    })
    const requesting = alice.waitForRequest(isAcquire)
    await rotate('Enter')
    await requesting
    await alice.getByRole('button', {name: 'Exit pose mode'}).click()
    await expect(
      alice.getByRole('button', {name: 'Exit pose mode'}),
    ).toHaveCount(0)
    await applied(alice, revision)
    releaseAcquire()
    await applied(alice, revision + 1)
    await applied(bob, revision + 1)
    const result = await readPose(alice)
    expect(result).not.toBe(initial)
    expect(await readPose(bob)).toBe(result)
    const {mixamorigHead: prior, ...unchanged} = JSON.parse(initial).bones
    const {mixamorigHead: changed, ...others} = JSON.parse(result).bones
    expect(changed.rotation).not.toEqual(prior.rotation)
    expect(others).toEqual(unchanged)
  } finally {
    releaseAcquire()
    await Promise.all([alice.close(), bob.close()])
  }
})

test('native material controls persist identical local and shared edits', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  for (const actor of ['local', 'alice']) {
    await ready(page, actor)
    const version = await page.evaluate(() => window.__shared.view().revision)

    await page.locator('[data-shared-target="box-b"]').click()
    const panel = page.locator(
      '[data-shared-properties="box-b"][data-property-group="material"]',
    )
    await panel.locator('input[name="color"]').fill('#5b2299')
    await panel.locator('input[name="roughness"]').fill('0.36')
    await panel.getByRole('button', {name: 'Apply', exact: true}).click()
    await applied(page, version + 1)
    await page.reload()
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    await applied(page, version + 1)
    expect(
      await page.evaluate(() => {
        const state =
          window.__shared.studio.getCommittedSceneState() as unknown as {
            sheetsById: {
              Scene: {
                staticOverrides: {
                  byObject: Record<
                    string,
                    {materialOverrides: {body_tbs0x9: unknown}}
                  >
                }
              }
            }
          }
        return state.sheetsById.Scene.staticOverrides.byObject['Box B']
          .materialOverrides.body_tbs0x9
      }),
    ).toMatchObject({color: '#5b2299', roughness: 0.36})
  }
})

test('overlapping material drafts require an explicit reload before resubmission', async ({
  browser,
  baseURL,
}) => {
  const options = {baseURL, viewport: {width: 1440, height: 900}}
  const a = await browser.newPage(options)
  const b = await browser.newPage(options)
  try {
    await Promise.all([ready(a, 'alice'), ready(b, 'bob')])
    const version = await a.evaluate(() => window.__shared.view().revision)
    const open = async (page: Page) => {
      await page.locator('[data-shared-target="box-c"]').click()
      return page.locator(
        '[data-shared-properties="box-c"][data-property-group="material"]',
      )
    }
    const [first, second] = await Promise.all([open(a), open(b)])
    await second.locator('[name="color"]').fill('#889922')
    await first.locator('[name="color"]').fill('#2244aa')
    await first.getByRole('button', {name: 'Apply'}).click()
    await applied(b, version + 1)
    await second.getByRole('button', {name: 'Apply'}).click()
    await expect
      .poll(() => b.evaluate(() => window.__shared.view().draft?.code))
      .toBe('CONFLICT')
    await applied(b, version + 1)
    await b.locator('[data-shared-action="draft"]').click()
    await b.locator('[data-shared-action="discard-draft"]').click()
    await second.getByRole('button', {name: 'Reload current values'}).click()
    await expect(second.locator('[name="color"]')).toHaveValue('#2244aa')
    await second.locator('[name="roughness"]').fill('0.25')
    await second.getByRole('button', {name: 'Apply'}).click()
    await applied(a, version + 2)
    await expect(first.locator('[name="color"]')).toHaveValue('#2244aa')
  } finally {
    await Promise.all([a.close(), b.close()])
  }
})

test('timeline track names sync from both editors and persist after reload', async ({
  browser,
  baseURL,
}) => {
  const host = await startBrowserTestHost('joint')
  const pages: Page[] = []
  const open = async (actor: string) => {
    const page = await browser.newPage({
      baseURL,
      viewport: {width: 1440, height: 900},
    })
    pages.push(page)
    await page.route('**/collaboration', async (route) => {
      const response = await route.fetch({
        url: host.url,
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + actor,
        },
      })
      await route.fulfill({response})
    })
    await ready(page, actor, 'zh-CN')
    return page
  }
  try {
    const page = await open('alice')
    const peer = await open('bob')
    const base = await page.evaluate(() => window.__shared.view().revision)
    const show = async (target: Page) => {
      await target.locator('[data-shared-target="film"]').click()
      const expand = target.getByTitle('展开时间轴', {exact: true})
      if (await expand.isVisible()) await expand.click()
      await target.locator('.cs-strip-row-span').first().click()
    }
    await show(page)
    await show(peer)
    const label = '.cs-strip-row-track-name'
    const field = '[data-track-name=sidebar]'
    const row = page.locator('[data-track-name=row]')
    await page.locator(label).first().dblclick()
    await row.fill('镜头推进')
    if (process.env.DREAMBIRD_EVIDENCE_DIR)
      await page.screenshot({path: resolve(evidence, 'track-row.png')})
    await row.press('Enter')
    await applied(peer, base + 1)
    await expect(peer.locator(field)).toHaveValue('镜头推进')
    await peer.locator(field).fill('取消此次改名')
    await peer.locator(field).press('Escape')
    await expect(peer.locator(field)).toHaveValue('镜头推进')
    await peer.locator(field).fill('开场推进')
    await peer.locator(field).press('Tab')
    await applied(page, base + 2)
    await expect(page.locator(label).first()).toHaveText('开场推进')
    await expect(page.locator(field)).toHaveValue('开场推进')
    await page.locator(field).click()
    if (process.env.DREAMBIRD_EVIDENCE_DIR)
      await page.screenshot({path: resolve(evidence, 'track-panel.png')})
    await page.reload()
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    await page.locator('.cs-first-screen').waitFor({state: 'detached'})
    await applied(page, base + 2)
    await show(page)
    await expect(page.locator(field)).toHaveValue('开场推进')
    await page.locator(field).fill('')
    await page.locator(field).press('Enter')
    await applied(peer, base + 3)
    await expect(peer.locator(label).first()).toHaveText('物体变换 1')
  } finally {
    await Promise.all(pages.map((page) => page.close()))
    await host.close()
  }
})

test('timeline strip selection moves and creates clips without manual identifiers', async ({
  browser,
  baseURL,
}) => {
  const host = await startBrowserTestHost('joint')
  const pages: Page[] = []
  const open = async (actor: string) => {
    const page = await browser.newPage({
      baseURL,
      viewport: {width: 1440, height: 900},
    })
    pages.push(page)
    await page.route('**/collaboration', async (route) => {
      const response = await route.fetch({
        url: host.url,
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + actor,
        },
      })
      await route.fulfill({response})
    })
    await ready(page, actor)
    return page
  }
  try {
    const page = await open('alice')
    const peer = await open('bob')
    const base = await page.evaluate(() => window.__shared.view().revision)
    await page.locator('[data-shared-target="film"]').click()
    await expandTimeline(page)
    const clips = page.locator('.cs-strip-row-span')
    await clips.first().click({timeout: 12000})
    const start = page.locator(
      '[data-studio-strip-properties] input[name=start]',
    )
    await expect(
      page.locator('[data-animation-track-properties]'),
    ).toBeVisible()
    await start.fill('2', {timeout: 8000})
    await start.press('Tab')
    await applied(page, base + 1)
    const actions = await openTimelineEditor(page, 'action_create')
    await actions.locator('input[name=start]').fill('5')
    await actions.getByRole('button', {name: 'Create', exact: true}).click()
    await applied(page, base + 2)
    await applied(peer, base + 2)
    await peer.locator('[data-shared-target="film"]').click()
    await expandTimeline(peer)
    await expect(peer.locator('.cs-strip-row-span')).toHaveCount(2)
    await page.reload()
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    await applied(page, base + 2)
    await page.locator('[data-shared-target="film"]').click()
    await expandTimeline(page)
    await expect(clips).toHaveCount(2)
    await clips.first().click()
    await expect(start).toHaveValue('2')
    await clips.last().click()
    await expect(start).toHaveValue('5')
  } finally {
    await Promise.all(pages.map((page) => page.close()))
    await host.close()
  }
})

test('native action keys and linked boolean inputs persist in both modes', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  const results = []
  for (const actor of ['local', 'alice']) {
    await ready(page, actor)
    const version = await page.evaluate(() => window.__shared.view().revision)
    await edit(page, position('box-d', 2.25, 0.5), version)
    await edit(page, position('box-c', 1.85, 0.7), version + 1)
    await applied(page, version + 2)

    await page.locator('[data-shared-target="film"]').click()
    await expandTimeline(page)
    await page.locator('.cs-strip-row-span').first().click({timeout: 10000})
    const panel = await openTimelineEditor(page, 'action_key')
    await panel.locator('select[name=channel]').selectOption('position')
    await panel.locator('input[name=time]').fill('0.5')
    await panel.getByLabel('X', {exact: true}).fill('2')
    await panel.locator('select[name="scope"]').selectOption('all')
    await panel.getByRole('button', {name: 'Create', exact: true}).click()
    await applied(page, version + 3)
    await page.keyboard.press('Escape')
    await page.locator('[data-shared-target="box-d"]').click()
    const fallback = page.locator('[data-property-group="modeling"]')
    if (await fallback.count()) {
      await fallback.locator('select[name="operand"]').selectOption('box-c')
      await fallback.locator('select[name="linked"]').selectOption('true')
      await fallback.getByRole('button', {name: 'Apply', exact: true}).click()
    } else {
      await page
        .getByRole('button', {name: 'Add modifier', exact: true})
        .click({timeout: 10000})
      await page
        .locator('.cs-modifier-menu')
        .getByRole('button', {name: 'Boolean', exact: true})
        .click()
      await page.getByRole('checkbox', {name: 'Link tool'}).check()
      await page.getByRole('combobox', {name: 'Tool solid'}).click()
      await page.getByRole('option', {name: 'Box C', exact: true}).click()
    }
    await applied(page, version + 4)
    await page.reload()
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    await applied(page, version + 4)
    const result = await page.evaluate(() => {
      const state =
        window.__shared.studio.getCommittedSceneState() as unknown as {
          sheetsById: {
            Scene: {
              staticOverrides: {
                byObject: Record<string, Record<string, string>>
              }
            }
          }
        }
      const objects = state.sheetsById.Scene.staticOverrides.byObject
      return {
        actions: JSON.parse(objects.Film.animationTracks).actions,
        modifiers: JSON.parse(objects['Box D'].modelingDocument).modifiers,
      }
    })
    expect(result.actions[0].channels[0].keys[1].value.x).toBe(2)
    expect(result.modifiers[0].kind).toBe('boolean')
    result.actions[0].channels[0].keys[1].id = 'generated'
    results.push(result)
  }
  expect(results[1]).toEqual(results[0])
})

test('local binary storage migrates large legacy records, saves offline and reloads history', async ({
  page,
}) => {
  const state = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        "process.stdout.write(JSON.stringify(require('./devEnv/gridFixture.ts').largeMeshScene(71)))",
      ],
      {
        cwd: resolve(__dirname, '..'),
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
      },
    ),
  )
  const objects = state.sheetsById.Scene.staticOverrides.byObject
  objects.Placements.list = JSON.stringify(
    JSON.parse(objects.Placements.list).filter(
      (item: {key: string}) => item.key !== 'Actor',
    ),
  )
  delete objects.Actor
  const document = String(
    state.sheetsById.Scene.staticOverrides.byObject.Box.modelingDocument,
  )
  const face = JSON.parse(document).base.editable.faces[0].id
  const record = createLocalEditBus({
    scene: 'playground',
    state,
    actorId: 'local',
  }).record()
  await page.addInitScript((data) => {
    const key = 'dreambird.playground.local-edit-bus'
    if (!sessionStorage.getItem(key + '.id')) sessionStorage.setItem(key, data)
  }, JSON.stringify(record))
  await ready(page, 'local')
  const read = () =>
    page.evaluate(() => {
      const state = window.__shared.view().snapshot!.state as {
        sheetsById: {
          Scene: {
            staticOverrides: {byObject: {Box: {modelingDocument: string}}}
          }
        }
      }
      return state.sheetsById.Scene.staticOverrides.byObject.Box
        .modelingDocument
    })
  expect(await read()).toBe(document)
  await page.context().setOffline(true)
  await edit(
    page,
    {
      uid: 'box',
      source:
        'target | meshEdit(' +
        JSON.stringify(
          JSON.stringify([{op: 'extrude', face, delta: [0, 0, 1]}]),
        ) +
        ', generation=0)',
    },
    0,
  )
  const changed = await read()
  expect(JSON.parse(changed).base.editable.generation).toBe(1)
  await edit(page, position('box', 3, 1), 1)
  const persisted = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const open = indexedDB.open('dreambird-local-edits')
      open.onsuccess = () => resolve(open.result)
    })
    const tx = db.transaction(['records', 'geometry'])
    const manifest = tx
      .objectStore('records')
      .get(sessionStorage.getItem('dreambird.playground.local-edit-bus.id')!)
    const blocks = tx.objectStore('geometry').getAll()
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve()
    })
    db.close()
    return {
      length: JSON.stringify(manifest.result).length,
      binary:
        blocks.result.length > 0 &&
        blocks.result.every((value) => value instanceof Uint8Array),
      legacy: sessionStorage.getItem('dreambird.playground.local-edit-bus'),
    }
  })
  expect(persisted.binary).toBe(true)
  expect(persisted.legacy).toBeNull()
  expect(persisted.length).toBeLessThan(document.length / 2)
  await page.context().setOffline(false)
  await page.reload()
  await page.waitForFunction(() => window.__shared?.view().revision === 2)
  expect(await read()).toBe(changed)
  expect(
    await page.evaluate(async () => (await window.__shared.client.undo()).ok),
  ).toBe(true)
  await applied(page, 3)
  expect(
    await page.evaluate(async () => (await window.__shared.client.redo()).ok),
  ).toBe(true)
  await applied(page, 4)
  expect(await read()).toBe(changed)
})

test('duplicated local tabs keep independent revisions after a divergent save', async ({
  page,
}) => {
  await ready(page, 'local')
  await edit(page, position('box-a', 1, 0), 0)
  const popup = page.waitForEvent('popup')
  await page.evaluate(() => {
    window.open(location.href, '_blank')
  })
  const copy = await popup
  await copy.waitForFunction(
    () => window.__shared?.view().revision === 1,
    undefined,
    {timeout: 35000},
  )
  const session = (p: Page) =>
    p.evaluate(() =>
      sessionStorage.getItem('dreambird.playground.local-edit-bus.id'),
    )
  expect(await session(copy)).toEqual(await session(page))
  await edit(page, position('box-a', 2, 0), 1)
  await edit(copy, position('box-a', 3, 0), 1)
  expect(await session(copy)).not.toEqual(await session(page))
  for (const [tab, x] of [
    [page, 2],
    [copy, 3],
  ] as const) {
    await tab.reload()
    await tab.waitForFunction(
      () => window.__shared?.view().revision === 2,
      undefined,
      {timeout: 35000},
    )
    expect(
      await tab.evaluate(
        () =>
          window.__shared.targets().find((t) => t.uid === 'box-a')?.position[0],
      ),
    ).toEqual(x)
  }
  await copy.close()
})

test('native OBJ import persists the same resource in local and shared modeling', async ({
  page,
}) => {
  const buffer = Buffer.alloc(320 * 1024, 'x')
  buffer.write(
    'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n#',
  )
  const uploads: Buffer[] = []
  page.on('request', (req) => {
    if (req.headers()['content-type'] === 'application/vnd.dreambird.import-v1')
      uploads.push(req.postDataBuffer()!)
  })
  await page.setViewportSize({width: 1440, height: 900})
  for (const actor of ['local', 'alice']) {
    await ready(page, actor)
    const initial = await page.evaluate(() => window.__shared.view().revision)
    await edit(
      page,
      {uid: 'box-b', source: 'target | boolean("box-a","union",linked=false)'},
      initial,
    )
    const base = initial + 1
    await applied(page, base)
    expect(await page.evaluate(() => window.__shared.select('box-b'))).toBe(
      true,
    )
    const input = page.locator('.cs-model-import input[type=file]')
    await expect(page.locator('.cs-modifier-step')).toHaveCount(1)
    await input.setInputFiles({
      name: 'tetra.obj',
      mimeType: 'text/plain',
      buffer,
    })
    await applied(page, base + 1)
    await page.evaluate(() => window.__shared.select('box-b'))
    await expect(page.locator('.cs-modifier-step')).toHaveCount(2)
    await input.setInputFiles({
      name: 'over.obj',
      mimeType: 'text/plain',
      buffer: Buffer.alloc(4 * 1024 * 1024, 'x'),
    })
    await expect(
      page.getByRole('alert').filter({hasText: /3,?866,?624 B/}),
    ).toBeVisible()
    expect(await page.evaluate(() => window.__shared.view().revision)).toBe(
      base + 1,
    )
    await page.reload()
    await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
    await applied(page, base + 1)
    const data = await page.evaluate(() => {
      const state = window.__shared.view().snapshot!.state as {
        sheetsById: {
          Scene: {
            staticOverrides: {
              byObject: Record<string, {modelingDocument: string}>
            }
          }
        }
      }
      const document =
        state.sheetsById.Scene.staticOverrides.byObject['Box B']
          .modelingDocument
      return JSON.parse(document).modifiers[1].asset.data
    })
    expect(data.startsWith('raw:')).toBe(true)
    expect(
      Buffer.from(
        Uint8Array.from(data.slice(4) as string, (c) => c.charCodeAt(0) - 256),
      ).equals(new Uint8Array(buffer)),
    ).toBe(true)
    expect(uploads.length).toBe(actor === 'local' ? 0 : 1)
    if (uploads.length) {
      const frame = uploads[0]
      expect(frame.length - buffer.length).toBeLessThan(1024)
      expect(
        frame
          .subarray(4 + frame.readUInt32BE(0))
          .equals(new Uint8Array(buffer)),
      ).toBe(true)
    }
  }
})

test('camera inspector commits lens and follow path settings to a peer', async ({
  browser,
  baseURL,
}) => {
  const host = await startBrowserTestHost('joint')
  const pages: Page[] = []
  const open = async (actor: string) => {
    const page = await browser.newPage({
      baseURL,
      viewport: {width: 1440, height: 900},
    })
    pages.push(page)
    await page.route('**/collaboration', async (route) => {
      const response = await route.fetch({
        url: host.url,
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + actor,
        },
      })
      await route.fulfill({response})
    })
    await ready(page, actor)
    return page
  }
  try {
    const page = await open('alice')
    const peer = await open('bob')
    await page.locator('[data-shared-target="camera:Shot"]').click()
    const inspector = page.getByTestId('DetailPanel-Object')
    const control = (name: string) => inspector.getByLabel(name, {exact: true})
    await control('Sensor fit').selectOption('HORIZONTAL', {timeout: 10000})
    await applied(page, 1)
    await control('Bound path').selectOption('Rail', {timeout: 10000})
    await applied(page, 2)
    await control('Path progress source').selectOption('independent', {
      timeout: 10000,
    })
    await applied(page, 3)
    await control('Follow path tangent').click({timeout: 10000})
    await applied(page, 4)
    await control('Follow path tilt').click({timeout: 10000})
    await applied(peer, 5)
    await peer.locator('[data-shared-target="camera:Shot"]').click()
    const remote = peer.getByTestId('DetailPanel-Object')
    await expect(remote.getByLabel('Sensor fit', {exact: true})).toHaveValue(
      'HORIZONTAL',
    )
    await expect(
      remote.getByLabel('Path progress source', {exact: true}),
    ).toHaveValue('independent')
    await expect(
      remote.getByLabel('Follow path tangent', {exact: true}),
    ).toBeChecked()
    await expect(
      remote.getByLabel('Follow path tilt', {exact: true}),
    ).not.toBeChecked()
  } finally {
    await Promise.all(pages.map((page) => page.close()))
    await host.close()
  }
})

test('native path and camera controls converge offline, alone and with a peer after reload', async ({
  browser,
  baseURL,
}) => {
  const results = []
  for (const mode of ['local', 'single', 'multi']) {
    const host =
      mode === 'local' ? undefined : await startBrowserTestHost('joint')
    const pages: Page[] = []
    const open = async (actor: string) => {
      const page = await browser.newPage({
        baseURL,
        viewport: {width: 1440, height: 900},
      })
      pages.push(page)
      if (host)
        await page.route('**/collaboration', async (route) => {
          const response = await route.fetch({url: host.url})
          await route.fulfill({response})
        })
      await ready(page, actor)
      return page
    }
    const read = (page: Page) =>
      page.evaluate(() => {
        const scene =
          window.__shared.studio.getCommittedSceneState() as unknown as {
            sheetsById: {
              Scene: {
                staticOverrides: {
                  byObject: {
                    Rail: {points: string}
                    Shot: {focalLength: number}
                  }
                }
              }
            }
          }
        const {Rail, Shot} = scene.sheetsById.Scene.staticOverrides.byObject
        return {Rail, Shot}
      })
    try {
      const page = await open(host ? 'alice' : 'local')
      const peer = mode === 'multi' ? await open('bob') : undefined

      await page.locator('[data-shared-target="path:Rail"]').click()
      const rail = page.locator(
        '[data-shared-properties="path:Rail"][data-property-group="path"]',
      )
      await rail.getByRole('button', {name: 'Path point', exact: true}).click()
      await rail.locator('select[name="id"]').selectOption('P3')
      for (const [axis, value] of Object.entries({X: '8', Y: '1', Z: '2'}))
        await rail.getByLabel(axis, {exact: true}).fill(value)
      const applyPath = rail.getByRole('button', {name: 'Apply', exact: true})
      await applyPath.click()
      await applied(page, 1)
      await rail.getByRole('button', {name: 'Point timing and tilt'}).click()
      await rail.locator('select[name="property"]').selectOption('tilt')
      await rail.locator('select[name="id"]').selectOption('P3')
      await rail.getByLabel('Tilt (°)', {exact: true}).fill('45')
      await applyPath.click()
      await applied(page, 2)
      await rail.getByRole('button', {name: 'Replace all points'}).click()
      const addPoint = rail.getByRole('button', {
        name: 'Add point',
        exact: true,
      })
      await addPoint.click()
      await addPoint.click()
      await rail.getByRole('button', {name: 'Remove P5', exact: true}).click()
      for (const [axis, value] of Object.entries({X: '10', Y: '2', Z: '3'}))
        await rail.getByLabel(`P4 ${axis}`, {exact: true}).fill(value)
      await applyPath.click()
      await applied(page, 3)
      await page.locator('[data-shared-target="camera:Shot"]').click()
      const focal = page.getByLabel('Focal length', {exact: true})
      await focal.click({timeout: 10000})
      await focal.fill('35')
      await focal.press('Enter')
      await applied(page, 4)
      const result = await read(page)
      const points = JSON.parse(result.Rail.points)
      expect(points).toHaveLength(4)
      expect(points[2]).toMatchObject({
        key: 'P3',
        position: {x: 8, y: 1, z: 2},
        tilt: Math.PI / 4,
      })
      expect(points[3]).toMatchObject({
        key: 'P4',
        position: {x: 10, y: 2, z: 3},
      })
      expect(result.Shot.focalLength).toBe(35)
      if (peer) {
        await applied(peer, 4)
        expect(await read(peer)).toEqual(result)
      }
      await page.reload()
      await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
      await applied(page, 4)
      expect(await read(page)).toEqual(result)
      if (peer && host) {
        const agents = await Promise.all(
          ['a', 'b'].map(async (suffix, i) => {
            const {stdout} = await promisify(execFile)(process.execPath, [
              resolve(__dirname, '../devEnv/processAgent.mjs'),
              host.url,
              'agent-' + suffix,
              'box-' + suffix,
              String(i + 5),
            ])
            return JSON.parse(stdout)
          }),
        )
        expect(new Set(agents.map((a) => a.pid)).size).toBe(2)
        expect(agents.map((a) => a.receipt.revision).sort()).toEqual([5, 6])
        for (const viewer of [page, peer]) {
          await applied(viewer, 6)
          expect(
            await viewer.evaluate(() =>
              ['box-a', 'box-b'].map(
                (uid) =>
                  window.__shared.targets().find((t) => t.uid === uid)
                    ?.position[0],
              ),
            ),
          ).toEqual([5, 6])
          expect(await read(viewer)).toEqual(result)
        }
      }
      results.push(result)
    } finally {
      await Promise.all(pages.map((page) => page.close()))
      await host?.close()
    }
  }
  expect(results[1]).toEqual(results[0])
  expect(results[2]).toEqual(results[0])
})

test('native local and fullbody IK agree after reload offline, alone and with a peer', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(180000)
  const results = []
  for (const mode of ['local', 'single', 'multi']) {
    const host =
      mode === 'local' ? undefined : await startBrowserTestHost('joint')
    const pages: Page[] = []
    const open = async (actor: string) => {
      const page = await browser.newPage({
        baseURL,
        viewport: {width: 1440, height: 900},
      })
      pages.push(page)
      if (host)
        await page.route('**/collaboration', async (route) => {
          const response = await route.fetch({url: host.url})
          await route.fulfill({response})
        })
      await ready(page, actor)
      return page
    }
    const readPose = (page: Page) =>
      page.evaluate(() => {
        const state =
          window.__shared.studio.getCommittedSceneState() as unknown as {
            sheetsById: {
              Scene: {staticOverrides: {byObject: {Actor: {pose: string}}}}
            }
          }
        return JSON.parse(
          state.sheetsById.Scene.staticOverrides.byObject.Actor.pose,
        ).bones
      })
    try {
      const page = await open(host ? 'alice' : 'local')
      const peer = mode === 'multi' ? await open('bob') : undefined
      const before = await readPose(page)

      await page.locator('[data-shared-target="actor"]').click()
      const panel = page.locator(
        '[data-shared-properties="actor"][data-property-group="transform"]',
      )
      await page.locator('[data-parameter-group=transform] > summary').click()
      const poses = []
      for (const solver of ['local', 'fullbody']) {
        await panel.locator('select[name="mode"]').selectOption(solver)
        await panel.locator('select[name="id"]').selectOption('armL')
        const coordinates =
          solver === 'local'
            ? {X: '1.1', Y: '1.4', Z: '-1.6'}
            : {X: '1.4', Y: '1.9', Z: '-1.7'}
        for (const [axis, value] of Object.entries(coordinates))
          await panel.getByLabel(axis, {exact: true}).fill(value)
        if (solver === 'fullbody') {
          await panel
            .getByText('Additional full body targets', {exact: true})
            .click()
          for (const [axis, value] of Object.entries({
            X: '-0.4',
            Y: '1.45',
            Z: '-1.9',
          }))
            await panel.getByLabel(`armR ${axis}`, {exact: true}).fill(value)
        }
        await panel.getByRole('button', {name: 'Apply', exact: true}).click()
        await applied(page, poses.length + 1)
        const pose = await readPose(page)
        expect(pose.mixamorigLeftArm.rotation).not.toEqual(
          before.mixamorigLeftArm.rotation,
        )
        if (solver === 'local')
          expect(pose.mixamorigHips).toEqual(before.mixamorigHips)
        else expect(pose.mixamorigHips).not.toEqual(before.mixamorigHips)
        if (peer) {
          await applied(peer, poses.length + 1)
          expect(await readPose(peer)).toEqual(pose)
        }
        poses.push(pose)
      }
      await page.reload()
      await page.waitForFunction(() => window.__shared?.viewport().length >= 4)
      await applied(page, 2)
      expect(await readPose(page)).toEqual(poses[1])
      results.push(poses)
    } finally {
      await Promise.all(pages.map((page) => page.close()))
      await host?.close()
    }
  }
  expect(results[1]).toEqual(results[0])
  expect(results[2]).toEqual(results[0])
})

for (const mode of ['local', 'single', 'multi']) {
  test(`native texture upload, replacement and removal persist in ${mode} mode`, async ({
    browser,
    baseURL,
  }) => {
    const host =
      mode === 'local' ? undefined : await startBrowserTestHost('joint')
    const pages: Page[] = []
    const open = async (token: string) => {
      const page = await browser.newPage({
        baseURL,
        viewport: {width: 1440, height: 900},
      })
      pages.push(page)
      if (host)
        await page.route(
          /^https?:\/\/[^/]+\/collaboration(?:\/texture\/[^/]+)?$/,
          async (route) => {
            const url = new URL(route.request().url())
            const response = await route.fetch({
              url: new URL(url.pathname, host.url).href,
            })
            await route.fulfill({response})
          },
        )
      await ready(page, token)
      return page
    }
    const read = (page: Page) =>
      page.evaluate(async () => {
        const state =
          window.__shared.studio.getCommittedSceneState() as unknown as {
            sheetsById: {
              Scene: {
                staticOverrides: {
                  byObject: {
                    'Box A': {
                      materialOverrides: {body_tbs0x9: {mapBlobId: string}}
                    }
                  }
                }
              }
            }
          }
        const id =
          state.sheetsById.Scene.staticOverrides.byObject['Box A']
            .materialOverrides.body_tbs0x9.mapBlobId
        if (!id) return id
        const image = await createImageBitmap(
          await window.__shared.textures!.read(id),
        )
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, 0, 0)
        image.close()
        return [...ctx.getImageData(0, 0, 1, 1).data]
      })
    try {
      const page = await open(host ? 'alice' : 'local')
      const peer = mode === 'multi' ? await open('bob') : undefined
      const editTexture = async (color?: string) => {
        await page.locator('[data-shared-target="box-a"]').click()
        const panel = page.locator(
          '[data-shared-properties="box-a"][data-property-group="material"]',
        )
        await panel.getByRole('button', {name: 'Texture', exact: true}).click()
        if (color) {
          const bytes = await page.evaluate(async (color) => {
            const canvas = document.createElement('canvas')
            const ctx = canvas.getContext('2d')!
            ctx.fillStyle = color
            ctx.fillRect(0, 0, 2, 2)
            const blob = await new Promise<Blob>((resolve) =>
              canvas.toBlob((value) => resolve(value!)),
            )
            return [...new Uint8Array(await blob.arrayBuffer())]
          }, color)
          await panel.locator('input[type=file]').setInputFiles({
            name: 'map.png',
            mimeType: 'image/png',
            buffer: Buffer.from(bytes),
          })
        }
        await panel.getByRole('button', {name: 'Apply', exact: true}).click()
      }
      for (const [i, color] of ['#ff0000', '#0000ff', undefined].entries()) {
        const expected =
          i === 0 ? [255, 0, 0, 255] : i === 1 ? [0, 0, 255, 255] : ''
        await test.step(`Apply texture revision ${i + 1}`, () =>
          editTexture(color))
        await applied(page, i + 1)
        expect(await read(page)).toEqual(expected)
        if (peer) {
          await applied(peer, i + 1)
          expect(await read(peer)).toEqual(expected)
        }
        await page.reload()
        await page.waitForFunction(
          () => window.__shared?.viewport().length >= 4,
        )
        await applied(page, i + 1)
        expect(await read(page)).toEqual(expected)
      }
    } finally {
      await Promise.all(pages.map((page) => page.close()))
      await host?.close()
    }
  })
}

test('model placement failure preserves each draft reason', async ({page}) => {
  await ready(page, 'local', 'zh-CN')
  const results = await page.evaluate(async () => {
    const shared = window.__shared
    const revision = shared.view().revision
    const place = (uid: string, id: string, name: string) =>
      shared.submitTarget(
        {
          uid,
          operation: 'place_model',
          args: [id, [5.426697551907132, 0, 17.769936819708924]],
          options: {name},
        },
        revision,
      )
    return [
      await place('missing-model', 'seed-model-missing', 'Female'),
      await place('reserved-name', 'seed-model-a61fa9b1cc08f6d6', 'Key Light'),
      shared.view().revision === revision,
    ]
  })
  expect(results).toEqual([false, false, true])
  await page.locator('[data-shared-action="draft"]').click()
  await expect(page.getByText(/当前场景未登记该模型/)).toBeVisible()
  await expect(page.getByText(/对象名称已被占用/)).toBeVisible()
})
