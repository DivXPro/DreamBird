import {test, expect, type Page, type Request} from '@playwright/test'
import {writeFileSync, mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import type {SharedEdit} from '../../../packages/workbench/src/scene/collaboration/protocol'
import type * as Protocol from '../../../packages/workbench/src/scene/collaboration/protocol'
const {
  createHeadlessSession,
  sharedHttp,
  sharedTargets,
}: typeof Protocol = require('../../../packages/workbench/dist/collaboration.mjs')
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
  const folder = resolve(__dirname, '../../../docs/verification/samples/p4')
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
    const undo = alice.getByRole('button', {name: 'Undo my edit'})
    await undo.click()
    await expect(alice.locator('.cs-shared [role="status"]')).toHaveText(
      'History boundary',
    )
    await expect(undo).toBeEnabled()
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
    await applied(bob, 11)
    await edit(bob, position('box-c', 1, 1.5), 11)
    const stale = await first.pipe({
      ...position('box-c', 1, 1),
      base: observed.revision,
    })
    expect(stale).toMatchObject({ok: false, code: 'CONFLICT'})
    const fresh = await first.observe({
      command: 'angle 45 25 model:Box C',
      quality: 'high',
    })
    expect(fresh).toMatchObject({ok: true, revision: 12})
    if (!fresh.ok || !fresh.image) throw Error('Missing renewed observation')
    expect(Buffer.from(fresh.image).readUInt32BE(16)).toBe(768)
    const layout = await second.refresh()
    expect(layout.ok).toBe(true)
    const floor = await first.observe({command: 'scene', quality: 'draft'})
    if (!floor.ok || !floor.image) throw Error('Missing scene observation')
    expect(floor.revision).toBe(12)
    expect(Buffer.from(floor.image).readUInt32BE(16)).toBeGreaterThan(256)
    writeFileSync(resolve(folder, 'layout.png'), floor.image)
    expect((await snapshot()).revision).toBe(12)
    const leaseRequest = alice.waitForRequest(isAcquire)
    const acquired = await alice.evaluate(
      async (input) => {
        const client = window.__shared.client
        return client.begin([input], 12)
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
    await edit(bob, position('box-a', -2, 1), 12)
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
    await applied(alice, 13)
    await applied(bob, 13)
    const last = await snapshot()
    expect(last.revision).toBe(13)
    expect((await read(alice))[0]).toEqual([-2, 1, 0])
    expect(await read(alice)).toEqual(await read(bob))
    await second.refresh()
    expect(second.view().snapshot).toEqual(last)
    const audit = await (await request.get('/collaboration/audit')).json()
    expect(audit).toHaveLength(13)
    expect(new Set(audit.map((row: any) => row.requestId)).size).toBe(13)
    expect(audit[4].linked).toBe(audit[3].requestId)
    expect(audit[4].linkedRevision).toBe(4)
    expect(audit[3]).toMatchObject({
      actor: {id: 'alice', type: 'human'},
      revision: 4,
    })
    expect(audit[10]).toMatchObject({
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

test('native cancellation, interrupted submission, draft reconciliation and narrow layout', async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({
    baseURL,
    viewport: {width: 1440, height: 900},
  })
  try {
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
      path: resolve(
        __dirname,
        '../../../docs/verification/samples/p4/narrow.png',
      ),
    })
    await page.context().setOffline(false)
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
      path: resolve(
        __dirname,
        '../../../docs/verification/samples/p4/takeover.png',
      ),
    })
    const next = await page.evaluate(
      () => window.__shared.viewport().find((item) => item.uid === 'box-d')!,
    )
    await page.evaluate(() => window.__shared.select('box-d'))
    await page.mouse.move(next.x, next.y)
    await page.keyboard.press('g')
    await page.mouse.move(next.x + 40, next.y, {steps: 3})
    await page.waitForFunction(() => window.__shared.view().lease)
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
    const folder = resolve(__dirname, '../../../docs/verification/samples/p4')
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
      await page.evaluate(() => window.__shared.select('box-a'))
      await page.mouse.move(point.x, point.y)
      await page.keyboard.press('g')
    }
    await page
      .getByRole('button', {name: 'Redo my edit'})
      .click({timeout: 15000})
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
    await expect(
      page.getByRole('button', {name: 'Undo my edit'}),
    ).toBeDisabled()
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
    await expect(page.getByRole('button', {name: 'Undo my edit'})).toBeEnabled()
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
