import {fork} from 'node:child_process'
import {once} from 'node:events'
import {resolve} from 'node:path'
import type {Browser} from '@playwright/test'
import type {BrowserTestControl, BrowserTestFixture} from './skillWorkflow'
import type {SharedRenderer} from '../../../packages/workbench/src/scene/collaboration/protocol'

export function sharedRenderer(
  browser: Browser,
  origin: string,
): SharedRenderer {
  return async (snapshot, request) => {
    const page = await browser.newPage()
    try {
      await page.addInitScript(
        (state) =>
          sessionStorage.setItem('takeover-modeling', JSON.stringify(state)),
        snapshot.state,
      )
      await page.goto(
        origin + '/src/testFixtures/takeover.html?modeling&capture',
      )
      await page.waitForFunction(() => 'takeoverHost' in window)
      await page.addScriptTag({
        type: 'module',
        url: '/src/testFixtures/sharedRender.ts',
      })
      await page.waitForFunction(
        (command) => window.sharedRender?.ready(command),
        request.command,
        // This third viewport shares software rendering with both editors.
        // Keep the geometry and first-screen gates for each capture.
        {timeout: 120000},
      )
      const data = await page.evaluate(
        (options) => window.sharedRender.capture(options),
        request,
      )
      return new Uint8Array(Buffer.from(data.split(',')[1], 'base64'))
    } catch (error) {
      // The public observation API deliberately hides renderer internals.
      console.error('Browser observation failed', error)
      throw error
    } finally {
      await page.close()
    }
  }
}

export async function startBrowserTestHost(fixture: BrowserTestFixture) {
  const child = fork(resolve(__dirname, 'skillWorkflow.ts'), [fixture], {
    execArgv: ['--conditions=import', '--import', 'tsx'],
  })
  const [url] = await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(([code]) => {
      throw new Error('Collaboration host exited: ' + code)
    }),
  ])
  return {
    url: String(url),
    async control(command: BrowserTestControl) {
      const finished = once(child, 'message')
      child.send(command)
      await finished
    },
    async close() {
      if (!child.connected) return
      const finished = once(child, 'exit')
      child.disconnect()
      await finished
    },
  }
}
