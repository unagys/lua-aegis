import { expect, test, type Locator, type Page } from '@playwright/test'

interface expected_box {
  x?: number
  y?: number
  width?: number
  height?: number
}

const __product_groups = ['Product hub', 'Marketplace', 'Integrations', 'Personal']
const __product_navigation = [
  'Overview',
  'Projects',
  'Users',
  'Rewards',
  'Storefront',
  'Products',
  'Discounts',
  'Sales',
  'Discord Bot',
  'Collaboration',
  'Settings',
]

const __expect_box = async (locator: Locator, expected: expected_box, tolerance = 2) => {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()

  for (const [key, value] of Object.entries(expected) as Array<[keyof expected_box, number]>) {
    expect(Math.abs((box?.[key] ?? Number.POSITIVE_INFINITY) - value), `${key} for ${await locator.getAttribute('data-testid') ?? 'element'}`).toBeLessThanOrEqual(tolerance)
  }
}

const __open_controls = async (page: Page) => {
  const controls = page.getByTestId('playground-controls')
  await controls.scrollIntoViewIfNeeded()

  if (!await controls.evaluate((element) => (element as HTMLDetailsElement).open)) {
    await controls.locator('summary').click()
  }

  return controls
}

const __select_control = async (page: Page, test_id: string) => {
  await __open_controls(page)
  const control = page.getByTestId(test_id)
  await control.scrollIntoViewIfNeeded()
  await control.click()
  await expect(control).toHaveAttribute('aria-pressed', 'true')
}

const __runtime_faults = (page: Page) => {
  const faults: string[] = []

  page.on('console', (message) => {
    if (message.type() === 'error') {
      faults.push(`console: ${message.text()}`)
    }
  })
  page.on('pageerror', (error) => faults.push(`page: ${error.message}`))

  return faults
}

test('matches the reference geometry and Lua Aegis product vocabulary', async ({ page }) => {
  const faults = __runtime_faults(page)
  const data_requests: string[] = []

  page.on('request', (request) => {
    if (request.resourceType() === 'fetch' || request.resourceType() === 'xhr') {
      data_requests.push(request.url())
    }
  })

  await page.goto('/')
  await expect(page.getByTestId('card-hero').getByRole('heading', { name: 'Lua Aegis workspace', exact: true })).toBeVisible()

  await __expect_box(page.getByTestId('workspace-frame'), { x: 49, y: 28, width: 1136, height: 660 }, 2)
  await __expect_box(page.getByTestId('workspace-sidebar'), { x: 50, y: 29, width: 172, height: 658 }, 3)
  await __expect_box(page.locator('.workspace_topbar'), { height: 56 }, 1)
  await __expect_box(page.getByTestId('card-hero'), { x: 237, y: 100, width: 612, height: 160 }, 3)
  await __expect_box(page.getByTestId('card-integration'), { x: 859, y: 100, width: 301, height: 160 }, 3)
  await __expect_box(page.getByTestId('card-system-status'), { y: 444, height: 160 }, 3)
  await __expect_box(page.getByTestId('card-activity'), { y: 444, height: 160 }, 3)

  const metric_boxes = await page.locator('.metric_card').evaluateAll((elements) => elements.map((element) => {
    const box = element.getBoundingClientRect()
    return { y: box.y, width: box.width, height: box.height }
  }))
  expect(metric_boxes).toHaveLength(3)
  expect(new Set(metric_boxes.map((box) => Math.round(box.y))).size).toBe(1)
  expect(Math.max(...metric_boxes.map((box) => box.width)) - Math.min(...metric_boxes.map((box) => box.width))).toBeLessThanOrEqual(1)
  expect(metric_boxes.every((box) => Math.abs(box.height - 164) <= 1)).toBe(true)

  await expect(page.locator('.nav_group_label')).toHaveText(__product_groups)
  await expect(page.locator('.nav_item_label')).toHaveText(__product_navigation)
  await expect(page.getByRole('heading', { name: 'Connect Discord Bot' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Total Executions' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Total Users' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Crackers Banned' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Execution activity' })).toBeVisible()
  await expect(page.getByText('Stripe', { exact: false })).toHaveCount(0)
  await expect(page.getByText('luaegis.net')).toBeVisible()

  const nameless_buttons = await page.locator('button').evaluateAll((buttons) => buttons.filter((button) => {
    const label = button.getAttribute('aria-label') ?? button.textContent ?? ''
    return label.trim().length === 0 && button.getAttribute('aria-hidden') !== 'true'
  }).length)
  expect(nameless_buttons).toBe(0)

  const controls_top = await page.getByTestId('playground-controls').evaluate((element) => element.getBoundingClientRect().top)
  expect(controls_top).toBeGreaterThanOrEqual(720)
  expect(await page.getByTestId('workspace-frame').evaluate((element) => getComputedStyle(element).borderRadius)).toBe('25px')
  expect(await page.locator('.hero_visual').evaluate((element) => getComputedStyle(element).backgroundImage)).toContain('hero-reference.jpg')
  expect(data_requests).toEqual([])
  expect(faults).toEqual([])

  await expect(page).toHaveScreenshot('desktop_reference.png')
})

test('renders every fixture state and announces product actions', async ({ page }) => {
  const faults = __runtime_faults(page)
  await page.goto('/')

  await __select_control(page, 'state-loading')
  await expect(page.getByRole('region', { name: 'Workspace hero loading' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Total Executions loading' })).toBeVisible()

  await __select_control(page, 'state-empty')
  await expect(page.getByRole('heading', { name: 'Your workspace is ready.' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Connect an integration' })).toBeVisible()
  await expect(page.getByTestId('card-hero').getByRole('button', { name: 'Create project' })).toBeVisible()

  await __select_control(page, 'state-degraded')
  await expect(page.getByTestId('card-hero').getByText('Some data delayed')).toBeVisible()
  await expect(page.getByText('Some systems need attention')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Review' })).toBeVisible()

  await __select_control(page, 'state-default')
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.getByTestId('new-action').click()
  await expect(page.getByTestId('action-announcement')).toHaveText('Project creation opened.')
  await page.getByRole('button', { name: 'Projects', exact: true }).last().click()
  await expect(page.getByTestId('action-announcement')).toHaveText('Projects opened.')
  await page.getByRole('button', { name: 'Connect Discord' }).click()
  await expect(page.getByTestId('action-announcement')).toHaveText('Discord connection started.')
  expect(faults).toEqual([])
})

test('collapses the sidebar without losing accessible navigation', async ({ page }) => {
  const faults = __runtime_faults(page)
  await page.goto('/')
  const skip_link = page.getByRole('link', { name: 'Skip to dashboard' })

  await page.keyboard.press('Tab')
  await expect(skip_link).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('#dashboard-main')).toBeFocused()

  const sidebar = page.getByTestId('workspace-sidebar')

  await page.getByTestId('toggle-sidebar').click()
  await expect(sidebar).toHaveClass(/is_collapsed/)
  await __expect_box(sidebar, { width: 62 }, 1)

  const nav_metadata = await page.locator('.nav_item').evaluateAll((items) => items.map((item) => ({
    label: item.getAttribute('aria-label'),
    title: item.getAttribute('title'),
  })))
  expect(nav_metadata).toEqual(__product_navigation.map((label) => ({ label, title: label })))

  await page.getByTestId('nav-storefront').click()
  await expect(page.getByTestId('action-announcement')).toHaveText('Storefront selected in the playground.')
  await page.getByTestId('toggle-sidebar').click()
  await expect(sidebar).not.toHaveClass(/is_collapsed/)
  expect(faults).toEqual([])
})

test('traps focus in the mobile drawer and restores it on close', async ({ page }) => {
  const faults = __runtime_faults(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await __select_control(page, 'viewport-mobile')
  await page.evaluate(() => window.scrollTo(0, 0))

  const opener = page.getByTestId('open-drawer')
  await opener.click()
  const drawer = page.getByTestId('mobile-drawer')
  const close = drawer.getByRole('button', { name: 'Close navigation' })

  await expect(drawer).toBeVisible()
  await expect(close).toBeFocused()
  await expect(page.getByTestId('preview-stage')).toHaveAttribute('inert', '')
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')

  await page.keyboard.press('Shift+Tab')
  await expect(drawer.getByTestId('nav-settings')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(opener).toBeFocused()
  await expect(page.getByTestId('preview-stage')).not.toHaveAttribute('inert', '')
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('')

  await opener.click()
  await page.getByTestId('mobile-drawer').getByTestId('nav-projects').click()
  await expect(page.getByTestId('mobile-drawer')).toHaveCount(0)
  await expect(page.getByTestId('action-announcement')).toHaveText('Projects selected in the playground.')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)

  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(page).toHaveScreenshot('mobile_reference.png')
  expect(faults).toEqual([])
})

test('keeps tablet and reduced-motion modes stable', async ({ page }) => {
  const faults = __runtime_faults(page)
  await page.setViewportSize({ width: 768, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await __select_control(page, 'viewport-tablet')
  await page.evaluate(() => window.scrollTo(0, 0))

  await expect(page.getByTestId('preview-stage')).toHaveAttribute('data-viewport', 'tablet')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)

  await __select_control(page, 'viewport-mobile')
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.getByTestId('open-drawer').click()
  const animation_duration = await page.locator('.mobile_drawer_panel').evaluate((element) => getComputedStyle(element).animationDuration)
  expect(Number.parseFloat(animation_duration)).toBeLessThanOrEqual(0.01)

  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 812, height: 375 })
  await page.evaluate(() => window.scrollTo(0, 0))
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  await expect(page.getByTestId('card-hero')).toBeVisible()
  expect(faults).toEqual([])
})
