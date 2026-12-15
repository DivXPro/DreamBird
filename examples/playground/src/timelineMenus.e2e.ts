import {expect, test} from '@playwright/test'

test.beforeEach(async ({page}) => {
  await page.goto('/src/testFixtures/cameraRegression.html')
  await page.getByRole('button', {name: /展开时间轴|Expand timeline/i}).click()
})

test('时间轴模式切换和选中对象过滤保持轨道与曲线一致', async ({page}) => {
  const bar = page.getByRole('toolbar', {name: /时间轴|Timeline/i})
  const outline = page.locator('.cs-studio-outline')
  const tracks = page.locator('[data-sequence-editor-tracks]')
  const inspector = page.getByTestId('DetailPanel-Object')
  const view = bar.getByRole('button', {name: /^(视图|View)$/i})
  const timeline = bar.getByRole('button', {name: /^(时间轴|Timeline)$/i})
  const graph = bar.getByRole('button', {name: /^(曲线编辑器|Graph Editor)$/i})
  const onlySelected = page.getByRole('menuitemcheckbox', {
    name: /仅显示选中对象|Only Show Selected/i,
  })
  const curves = page.getByRole('menuitemradio', {
    name: /曲线编辑器|Graph Editor/i,
  })
  await timeline.click()
  await expect(curves).toBeDisabled()
  await page.getByRole('menuitemradio', {name: /关键帧|Keyframes/i}).click()
  await outline.getByText('Key Light', {exact: true}).click()
  await inspector
    .getByRole('button', {
      name: /强度 · 插入关键帧|intensity · Insert keyframe/i,
    })
    .click()
  const keyed = inspector.locator('[data-animation-state="keyed"]')
  await expect(keyed).toHaveCount(1)
  await inspector.locator('[data-keyframe-state="on"]').click()
  await expect(keyed).toHaveCount(0)
  await expect(
    inspector.locator('[data-animation-state="animated"]'),
  ).toHaveCount(0)
  await bar.getByRole('button', {name: /^(关键帧|Keyframes)$/i}).click()
  await curves.click()
  await expect(graph).toBeVisible()
  const intensity = tracks
    .locator('[data-track-menu]')
    .filter({hasText: /强度|intensity/i})
    .last()
  await expect(intensity.locator('button')).toHaveCount(0)
  await intensity.click({button: 'right'})
  await expect(
    page.getByRole('menuitem', {name: /隐藏动画曲线|Hide animation curve/i}),
  ).toBeVisible()
  await page
    .getByRole('menuitem', {name: /插入关键帧|Insert keyframe/i})
    .click()
  await expect(inspector.locator('[data-keyframe-state="on"]')).toBeVisible()
  await intensity.press('Shift+F10')
  await expect(
    page.getByRole('menuitem', {name: /删除关键帧|Delete keyframe/i}),
  ).toBeVisible()
  await expect(
    page.getByRole('menuitem', {name: /上一关键帧|Previous keyframe/i}),
  ).toBeDisabled()
  await expect(
    page.getByRole('menuitem', {name: /下一关键帧|Next keyframe/i}),
  ).toBeDisabled()
  await page.keyboard.press('Escape')
  await bar.locator('[data-timeline-next-frame]').click()
  await expect(
    inspector.locator('[data-animation-state="animated"]'),
  ).toHaveCount(1)
  await intensity.click({button: 'right'})
  await page
    .getByRole('menuitem', {name: /上一关键帧|Previous keyframe/i})
    .click()
  await expect(bar).toContainText('00:00:00 / 00:10:00')
  await view.click()
  await onlySelected.click()
  await outline.getByText('Debris 2', {exact: true}).click()
  await expect(tracks.getByText('Key Light', {exact: true})).toBeHidden()
  await bar.getByRole('button', {name: /^(关键帧|Keyframes)$/i}).click()
  await page.getByRole('menuitemradio', {name: /^(时间轴|Timeline)$/i}).click()
  await view.click()
  await expect(onlySelected).toBeChecked()
  await onlySelected.click()
  await expect(tracks.getByText('Key Light', {exact: true})).toBeVisible()
  await expect(timeline).toBeVisible()
})

test('关键帧范围、播放头定位和完整时间范围分别调整视图', async ({page}) => {
  const bar = page.getByRole('toolbar', {name: /时间轴|Timeline/i})
  const view = bar.getByRole('button', {name: /^(视图|View)$/i})
  const ticks = page.locator('[data-sequence-editor-tracks] .full-unit')
  await page
    .locator('.cs-studio-outline')
    .getByText('Key Light', {exact: true})
    .click()
  const inspector = page.getByTestId('DetailPanel-Object')
  await inspector
    .getByRole('button', {
      name: /强度 · 插入关键帧|intensity · Insert keyframe/i,
    })
    .click()
  await expect(inspector.locator('[data-keyframe-state="on"]')).toBeVisible()
  await view.click()
  await page
    .getByRole('menuitem', {name: /显示全部关键帧|Frame All Keyframes/i})
    .click()
  await expect(ticks).toHaveCount(1)
  await expect(ticks.first()).toHaveText('00:00:00')
  await bar.locator('[data-timeline-end]').click()
  await expect(bar).toContainText('00:10:00 / 00:10:00')
  await view.click()
  await page
    .getByRole('menuitem', {name: /居中显示播放头|Center on playhead/i})
    .click()
  await expect(ticks.first()).toHaveText('00:10:00')
  await view.click()
  await page
    .getByRole('menuitem', {name: /显示完整时间范围|Frame Scene Range/i})
    .click()
  await expect(ticks.first()).toHaveText('00:00:00')
  await expect(ticks.nth(5)).toHaveText('00:05:00')
  await expect(bar).toContainText('00:10:00 / 00:10:00')
})

test('视图菜单、时间单位和播放控制', async ({page}) => {
  const bar = page.getByRole('toolbar', {name: /时间轴|Timeline/i})
  const view = bar.getByRole('button', {name: /^(视图|View)$/i})
  const timecode = page.getByRole('menuitemcheckbox', {
    name: /使用时间码|Use Timecode/i,
  })
  const all = page.getByRole('menuitem', {
    name: /显示全部关键帧|Frame All Keyframes/i,
  })
  const markers = page.getByRole('menuitemcheckbox', {
    name: /显示标记|Show Markers/i,
  })
  await view.click()
  await expect(all).toBeDisabled()
  await expect(markers).toBeChecked()
  await markers.click()
  await view.click()
  await expect(markers).not.toBeChecked()
  await expect(timecode).toBeChecked()
  await timecode.click()
  await expect(bar).toContainText('0 / 300')
  await bar.getByText('300', {exact: true}).click()
  await expect(bar.getByRole('textbox')).toHaveValue('300')
  await bar.getByRole('textbox').fill('150')
  await bar.getByRole('textbox').press('Enter')
  await bar.locator('[data-timeline-next-frame]').click()
  await expect(bar).toContainText('1 / 150')
  await view.click()
  await timecode.click()
  await expect(bar).toContainText('00:00:01 / 00:05:00')
  const next = bar.locator('[data-timeline-next-frame]')
  await expect(next.locator('..')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  )
  await page.setViewportSize({width: 360, height: 720})
  await expect(view).toBeInViewport()
  await expect(bar.getByText('00:05:00', {exact: true})).toBeInViewport({
    ratio: 1,
  })
})
