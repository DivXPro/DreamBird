import {test, expect} from '@playwright/test'

const isMac = process.platform === 'darwin'

const delay = (dur: number) =>
  new Promise((resolve) => setTimeout(resolve, dur))

test.describe('setting-static-props', () => {
  test('shows properties directly and keeps vector rows aligned', async ({
    page,
  }) => {
    await page.goto('./tests/setting-static-props/?selectObject')

    const detailPanel = page.getByTestId('DetailPanel-Object')
    const expandPosition = detailPanel.getByRole('button', {
      name: 'position',
      exact: true,
    })
    const propertyName = detailPanel.getByText('position', {exact: true})
    const leafKeyframes = detailPanel.locator('[data-keyframe-state]')
    await expect(detailPanel.getByText('Props', {exact: true})).toHaveCount(0)
    await expect(leafKeyframes).toHaveCount(0)
    await expect(expandPosition).toHaveAttribute('aria-expanded', 'false')
    await expect(detailPanel.getByRole('textbox')).toHaveCount(2)
    const positionX = detailPanel.getByRole('textbox', {
      name: 'position X',
      exact: true,
    })
    await expect(positionX).toHaveCSS('font-variant-numeric', 'tabular-nums')
    const field = detailPanel.locator('[data-axis="x"]').locator('..')
    await positionX.hover()
    await expect(field).toHaveCSS('outline-style', 'none')
    await positionX.focus()
    await expect(field).toHaveCSS('outline-style', 'solid')
    await positionX.blur()
    await expect(
      detailPanel.getByRole('textbox', {name: 'position Y', exact: true}),
    ).toBeVisible()
    const staticPosition = await propertyName.boundingBox()
    expect(staticPosition).not.toBeNull()

    await propertyName.click({button: 'right'})
    const menu = page.getByRole('menu')
    await expect(menu.getByText('position', {exact: true})).toBeVisible()
    await menu.getByRole('menuitem', {name: 'Add animation tracks'}).click()
    await expect(page.getByTitle('x', {exact: true})).toBeVisible()
    await expect(expandPosition.locator('..').locator('svg')).toHaveCount(1)
    await expect(leafKeyframes).toHaveCount(0)

    const animatedPosition = await propertyName.boundingBox()
    expect(animatedPosition?.x).toBe(staticPosition?.x)

    await expandPosition.click()
    await expect(expandPosition).toHaveAttribute('aria-expanded', 'true')
    await expect(detailPanel.getByText('X', {exact: true})).toBeVisible()
    await expect(detailPanel.getByRole('textbox')).toHaveCount(2)
    await expect(leafKeyframes).toHaveCount(2)
  })

  test('drags a number from the axis label, field edge and value', async ({
    page,
  }) => {
    await page.goto('./tests/setting-static-props/?selectObject')
    const panel = page.getByTestId('DetailPanel-Object')
    const axis = panel.locator('[data-axis="x"]')
    const field = axis.locator('..')
    const input = field.getByRole('textbox')
    await expect(input).toBeVisible()
    const label = await axis.boundingBox()
    const box = await field.boundingBox()
    if (!label || !box) throw new Error('Missing position X field')

    for (const [x, y] of [
      [label.x + label.width / 2, label.y + label.height / 2],
      [box.x + box.width / 2, Math.ceil(box.y)],
      [box.x + box.width - 12, box.y + box.height / 2],
    ]) {
      const before = await input.inputValue()
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x - 24, y, {steps: 5})
      await page.mouse.up()
      await expect(input).not.toHaveValue(before)
    }
  })

  test('adds a property track and toggles its keyframe with the keyboard', async ({
    page,
  }) => {
    await page.goto('./tests/setting-static-props/?selectObject')

    const detailPanel = page.getByTestId('DetailPanel-Object')
    await detailPanel
      .getByRole('button', {name: 'position', exact: true})
      .click()
    await detailPanel.getByText('X', {exact: true}).click({button: 'right'})
    const menu = page.getByRole('menu')
    await expect(menu.getByText('position X', {exact: true})).toBeVisible()
    await expect(
      menu.getByRole('menuitem', {name: 'Add to timeline'}),
    ).toBeVisible()
    await page.keyboard.press('Escape')

    const addTrack = detailPanel.getByRole('button', {
      name: 'position X · Add to timeline',
    })
    await expect(addTrack).toHaveAttribute('data-keyframe-state', 'unsequenced')
    await addTrack.focus()
    await page.keyboard.press('Enter')

    const addKeyframe = detailPanel.getByRole('button', {
      name: 'position X · Insert keyframe',
    })
    await expect(addKeyframe).toHaveAttribute('data-keyframe-state', 'off')
    await expect(addKeyframe).toBeFocused()
    await page.keyboard.press('Space')

    const removeKeyframe = detailPanel.getByRole('button', {
      name: 'position X · Delete keyframe',
    })
    await expect(removeKeyframe).toHaveAttribute('data-keyframe-state', 'on')
    await expect(removeKeyframe).toBeFocused()
    await page.keyboard.press('Space')
    await expect(addKeyframe).toHaveAttribute('data-keyframe-state', 'off')
  })

  // temporarily skipping this test until undo/redo is implemented in Saaz
  test.skip('Undo/redo', async ({page}) => {
    await page.goto('./tests/setting-static-props/')
    // https://github.com/microsoft/playwright/issues/12298
    // The div does in fact intercept pointer events, but it is meant to 🤦‍
    await page
      .locator('span:has-text("sample object")')
      .first()
      .click({force: true})

    const detailPanel = page.locator('[data-testid="DetailPanel-Object"]')

    const firstInput = detailPanel.locator('input[type="text"]').first()
    // Click input[type="text"] >> nth=0
    await firstInput.click()
    // Fill input[type="text"] >> nth=0
    await firstInput.fill('1')
    // Press Enter
    await firstInput.press('Enter')
    const secondInput = detailPanel.locator('input[type="text"]').nth(1)
    // Click input[type="text"] >> nth=1
    await secondInput.click()
    // Fill input[type="text"] >> nth=1
    await secondInput.fill('2')
    // Press Enter
    await secondInput.press('Enter')

    const metaKey = isMac ? 'Meta' : 'Control'

    // Press z with modifiers
    await page.locator('body').press(`${metaKey}+z`)
    await expect(firstInput).toHaveAttribute('value', '1')
    await expect(secondInput).toHaveAttribute('value', '0')
    await page.locator('body').press(`${metaKey}+Shift+z`)
    await expect(firstInput).toHaveAttribute('value', '1')
    await expect(secondInput).toHaveAttribute('value', '2')

    await expect(page).toHaveScreenshot()
  })
})
