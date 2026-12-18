import {expect, test} from '@playwright/test'

test('toolbar stays centered when the inspector collapses or hides', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await page.goto('/src/testFixtures/cameraRegression.html')
  await page.locator('.cs-studio-outline').getByText('Key Light').click()
  const toggle = page.locator('.cs-studio-inspector-toggle')
  const toolbar = page.locator('.cs-toolbar-bar')
  const centered = async () => {
    await expect
      .poll(() =>
        toolbar.evaluate((el) => {
          const viewport = el.closest('.cs-editor')!.getBoundingClientRect()
          const bar = el.getBoundingClientRect()
          return Math.abs(bar.left + bar.right - viewport.left - viewport.right)
        }),
      )
      .toBeLessThan(2)
  }
  await expect(toggle).toBeVisible()
  await centered()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await centered()
  await page.keyboard.press('Alt+Shift+Backslash')
  await expect(toggle).toBeHidden()
  await centered()
})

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
      name: /强度 · 插入关键帧|intensity · Insert keyframe/i,
    })
    .click()
  await expect(empty).toBeHidden()
  await expect(inspector.locator('[data-keyframe-state="on"]')).toHaveCount(1)
})

test('model picker fits its results and reuses the collapsed outline space', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/cameraRegression.html')
  const outline = page.locator('.cs-studio-outline')
  await page.locator('.cs-studio-outline-toggle').click()
  await page.locator('[data-tool-menu=add]').click()
  await page.locator('[data-command="add.model"]').click()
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

test('narrow panels share a column without changing the wide layout', async ({
  page,
}) => {
  await page.setViewportSize({width: 720, height: 800})
  await page.goto('/src/testFixtures/cameraRegression.html')
  const outline = page.locator('.cs-studio-outline')
  const inspector = page.getByTestId('DetailPanel-Object')
  const left = page.locator('.cs-studio-outline-toggle')
  const right = inspector.locator('.cs-studio-inspector-toggle')
  await outline.getByText('Key Light', {exact: true}).click()
  await expect(right).toBeVisible()
  expect((await outline.boundingBox())!.width).toBeGreaterThanOrEqual(216)
  expect((await inspector.boundingBox())!.width).toBeGreaterThanOrEqual(306)
  await right.click()

  for (const width of [390, 320]) {
    await page.setViewportSize({width, height: 800})
    await expect(left).toHaveAttribute('aria-expanded', 'false')
    await expect(right).toHaveAttribute('aria-expanded', 'true')
    const a = (await outline.boundingBox())!
    const b = (await inspector.boundingBox())!
    expect(b.y).toBeGreaterThan(a.y + a.height)
    expect(b.x).toBe(a.x)
    expect(b.width).toBe(a.width)
    expect(b.width).toBeGreaterThanOrEqual(Math.min(306, width - 24))
    expect(b.x + b.width).toBeLessThanOrEqual(width - 12)
    expect(
      await inspector
        .locator('#theatre-inspector-content')
        .evaluate((body) => body.scrollWidth <= body.clientWidth),
    ).toBe(true)
  }

  await left.click()
  await expect(right).toHaveAttribute('aria-expanded', 'false')
  await outline.getByText('Debris 2', {exact: true}).click()
  await expect(right).toHaveAttribute('aria-expanded', 'true')
  await expect(left).toHaveAttribute('aria-expanded', 'false')
  await page.setViewportSize({width: 960, height: 800})
  await expect(left).toHaveAttribute('aria-expanded', 'true')
  await expect(right).toHaveAttribute('aria-expanded', 'false')
})

test('outline visibility buttons stay out of keyboard focus', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await page.goto('/src/testFixtures/cameraRegression.html')
  const tree = page.locator('.cs-studio-outline')
  const light = tree.locator('[data-object-key="Key Light"]')
  const eye = light.getByRole('button')
  await expect(eye).toHaveAttribute('tabindex', '-1')
  await page.mouse.move(800, 500)
  await expect(eye).toHaveCSS('opacity', '0')
  await light.hover()
  await expect(eye).toHaveCSS('opacity', '0.65')
  const openIcon = await eye.locator('svg').innerHTML()
  await eye.click()
  await expect(eye).not.toBeFocused()
  await page.mouse.move(800, 500)
  await expect(eye).toHaveCSS('opacity', '0.65')
  expect(await eye.locator('svg').innerHTML()).not.toBe(openIcon)
  await expect(tree.locator('[data-object-hidden]')).toHaveCount(1)
  for (const key of ['Tab', 'Shift+Tab']) {
    await page.keyboard.press(key)
    await expect(tree.locator('button:focus')).toHaveCount(0)
  }
  await eye.click()
  await expect(tree.locator('[data-object-hidden]')).toHaveCount(0)
  await page.mouse.move(800, 500)
  await expect(eye).toHaveCSS('opacity', '0')
})

test('outline object menu ends with Delete', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await page.goto('/src/testFixtures/cameraRegression.html')
  const light = page.locator('.cs-studio-outline [data-object-key="Key Light"]')
  await light.click({button: 'right'})
  const entries = page.getByRole('menuitem')
  await expect(entries.filter({hasText: 'New collection'})).toBeVisible()
  await expect(entries.last()).toHaveText('Delete')
})

test('outline selection, order, grouping and visibility stay in sync', async ({
  page,
}) => {
  await page.setViewportSize({width: 1440, height: 900})
  await page.goto('/src/testFixtures/cameraRegression.html')
  const tree = page.locator('.cs-studio-outline')
  const rows = tree.locator('[data-object-key]')
  const light = tree.locator('[data-object-key="Key Light"]')
  const box = tree.locator('[data-object-key="Debris 2"]')
  await expect(box).toBeVisible()
  await light.click()
  await box.click({modifiers: ['Control']})
  await expect(tree.locator('[data-object-key].selected')).toHaveCount(2)
  await box.getByRole('button', {name: 'Hide'}).click()
  await expect(tree.locator('[data-object-hidden]')).toHaveCount(2)
  await light.getByRole('button', {name: 'Show'}).click()
  await expect(tree.locator('[data-object-hidden]')).toHaveCount(0)
  await box.click()
  await box.dragTo(light, {targetPosition: {x: 55, y: 3}})
  await expect(rows.first()).toHaveAttribute('data-object-key', 'Debris 2')
  await box.click()
  await light.click({modifiers: ['Shift']})
  await expect(tree.locator('[data-object-key].selected')).toHaveCount(2)
  await light.click({button: 'right'})
  await page.getByText('New collection', {exact: true}).click()
  await tree.locator('input').fill('Set A')
  await tree.locator('input').press('Enter')
  const group = tree.locator('[data-header]').filter({hasText: 'Set A'})
  await box.click()
  await group.click()
  await expect(tree.locator('[data-object-key].selected')).toHaveCount(2)
  await group.getByRole('button', {name: 'Hide'}).click()
  await expect(
    tree.locator('[data-object-key][data-object-hidden]'),
  ).toHaveCount(2)
  await group.getByRole('button', {name: 'Show'}).click()
  await box.click({button: 'right'})
  await page.getByText('Remove from collection', {exact: true}).click()
  await expect(group.getByRole('button')).toHaveCount(0)
  await light.dragTo(group)
  await expect(group.getByRole('button', {name: 'Hide'})).toBeVisible()
})

test('native Tab navigation skips the viewport toolbar in both directions', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/cameraRegression.html')
  const stack = page.locator('.cs-toolbar-stack')
  await expect(stack.locator('[data-tool-menu="add"]')).toBeVisible()
  await stack.evaluate((el) => {
    const before = document.createElement('input')
    const after = document.createElement('input')
    before.id = 'before-tools'
    after.id = 'after-tools'
    el.before(before)
    el.after(after)
    before.focus()
  })
  await page.keyboard.press('Tab')
  await expect(page.locator('#after-tools')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('#before-tools')).toBeFocused()
  await stack.locator('[data-tool-menu="add"]').click()
  await expect(page.locator('[data-tool-menu-content="add"]')).toBeVisible()
})
