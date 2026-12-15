import type {Page, TestInfo} from '@playwright/test'
import {writeFile} from 'node:fs/promises'

// Takeover hosts only synthetic fixtures. Save committed scene data for replay,
// never the bridge configuration, authorization headers or IndexedDB.
export async function captureFailedModel({page}: {page: Page}, info: TestInfo) {
  if (info.status === info.expectedStatus || page.isClosed()) return
  const state = await page
    .evaluate(() => window.takeoverHost?.getCommittedSceneState())
    .catch(() => undefined)
  if (!state) return
  await attachJSON(info, 'failed-model', state)
}

export async function attachJSON(info: TestInfo, name: string, data: unknown) {
  const path = info.outputPath(name + '.json')
  await writeFile(path, JSON.stringify(data, null, 2))
  await info.attach(name, {path, contentType: 'application/json'})
}
