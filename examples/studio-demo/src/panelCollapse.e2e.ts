import {expect, test} from '@playwright/test'

test('camera side panels collapse independently to matching headers', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/cameraRegression.html')
  const outline = page.locator('.cs-studio-outline')
  const inspector = page.getByTestId('DetailPanel-Object')
  const left = page.locator('.cs-studio-outline-toggle')
  const right = inspector.locator('.cs-studio-inspector-toggle')
  const light = outline.getByText('Key Light', {exact: true})
  await light.click()
  await expect(right).toBeVisible()
  const section = inspector
    .locator('details')
    .filter({hasText: /对象变换|Transform/i})
  const group = section.locator('summary')
  await group.click()
  await expect(section).toHaveJSProperty('open', false)
  await right.press('Enter')
  await expect(right).toHaveAttribute('aria-expanded', 'false')
  await expect(group).toBeHidden()
  await expect(inspector.getByRole('textbox')).toHaveCount(0)
  await expect(light).toBeVisible()
  await right.click()
  await expect(section).toHaveJSProperty('open', false)
  await group.click()
  await right.click()
  await outline.getByText('Debris 2', {exact: true}).click()
  await expect(inspector.getByText(/Debris 2$/)).toBeVisible()
  await expect(right).toHaveAttribute('aria-expanded', 'false')
  await left.click()
  await expect(light).toBeHidden()
  for (const width of [1280, 1024]) {
    await page.setViewportSize({width, height: 720})
    const a = await outline.boundingBox()
    const b = await inspector.boundingBox()
    expect(b?.y).toBe(a?.y)
    expect(b?.height).toBe(a?.height)
    await expect(right).toBeVisible()
  }
  await right.click()
  await expect(inspector.getByRole('textbox').first()).toBeVisible()
  await expect(light).toBeHidden()
  await page.keyboard.press('Alt+Shift+Backslash')
  await expect(outline).toBeHidden()
  await expect(inspector).toBeHidden()
  await page.keyboard.press('Alt+Shift+Backslash')
  await expect(right).toHaveAttribute('aria-expanded', 'true')
  await expect(left).toHaveAttribute('aria-expanded', 'false')
  await left.click()
  await light.click()
  await expect(inspector.getByText('Key Light', {exact: true})).toBeVisible()
  await page.getByRole('button', {name: /展开时间轴|Expand timeline/i}).click()
  const empty = page.getByText(/菱形按钮|diamond next to a property/i)
  await expect(empty).toBeVisible()
  await inspector
    .getByRole('button', {
      name: /强度 · 为属性创建动画通道|intensity · Add to timeline/i,
    })
    .click()
  await expect(empty).toBeHidden()
  await expect(inspector.locator('[data-keyframe-state="off"]')).toHaveCount(1)
})

test('model picker fits its results and reuses the collapsed outline space', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/cameraRegression.html')
  const outline = page.locator('.cs-studio-outline')
  await page.locator('.cs-studio-outline-toggle').click()
  await page.getByRole('button', {name: /添加模型|Add model/i}).click()
  const picker = page.locator('.cs-library-picker-model')
  const folders = picker.locator('.cs-model-folder')
  await expect(folders.first()).toBeVisible()
  await expect
    .poll(async () => (await picker.boundingBox())?.x)
    .toBe((await outline.boundingBox())?.x)
  await folders.first().click()
  await expect(picker.locator('.cs-model-card')).toHaveCount(2)
  await expect
    .poll(async () => (await picker.boundingBox())?.height)
    .toBeLessThan(400)
  await picker.getByRole('searchbox').fill('no-such-model')
  await expect(picker.locator('.cs-picker-footer')).toBeHidden()
  await picker.getByRole('button', {name: /清空搜索|Clear search/i}).click()
  await expect(picker.locator('.cs-model-card')).toHaveCount(2)
  await picker.locator('.cs-picker-back').click()
  await folders.nth(3).click()
  const grid = picker.locator('.cs-asset-grid')
  await expect
    .poll(() => grid.evaluate((el) => el.scrollHeight > el.clientHeight))
    .toBe(true)
})
