import { expect, test, type Browser, type Page } from '@playwright/test'

const profile = {
  id: 404,
  login: 'pilot',
  name: 'Galaxy Pilot',
  avatar_url: 'https://avatars.example/pilot.png',
  html_url: 'https://github.com/pilot',
  bio: null,
  followers: 12,
  public_repos: 1,
}

const repositories = [
  {
    id: 1,
    name: 'typescript-flight',
    html_url: 'https://github.com/pilot/typescript-flight',
    description: null,
    fork: false,
    archived: false,
    is_template: false,
    language: 'TypeScript',
    stargazers_count: 10,
    forks_count: 0,
    size: 120,
    updated_at: '2026-01-03T00:00:00Z',
  },
]

async function openOnPhone(browser: Browser, viewport = { width: 844, height: 390 }) {
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
    viewport,
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()
  await page.route('https://api.github.com/**', async (route) => {
    const url = new URL(route.request().url())
    await route.fulfill({
      json: url.pathname.endsWith('/repos') ? repositories : profile,
      headers: { 'access-control-expose-headers': 'Link' },
    })
  })
  await page.goto('/pilot')
  await expect(page.locator('[data-app-state="exploration"]')).toBeVisible()
  return { context, page }
}

async function flightNumber(page: Page, name: string) {
  return Number(await page.getByTestId('flight-state').getAttribute(name))
}

async function holdPointer(page: Page, testId: string, offset = { x: 0, y: 0 }) {
  const box = await page.getByTestId(testId).boundingBox()
  if (!box) throw new Error(`${testId} no es visible`)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + offset.x, box.y + box.height / 2 + offset.y)
}

test('un móvil en horizontal muestra el joystick y los botones de impulso', async ({ browser }) => {
  const { context, page } = await openOnPhone(browser)

  await expect(page.locator('[data-input-mode="touch"]')).toBeVisible()
  await expect(page.getByTestId('touch-joystick')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Acelerar' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Frenar' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Turbo' })).toBeVisible()
  await expect(page.getByText('Gira el móvil en horizontal')).toBeHidden()

  const joystick = await page.getByTestId('touch-joystick').boundingBox()
  const forward = await page.getByTestId('touch-forward').boundingBox()
  expect(joystick!.x).toBeLessThan(844 / 3)
  expect(forward!.x).toBeGreaterThan((844 * 2) / 3)

  await context.close()
})

test('los controles táctiles aceleran, activan el turbo y giran la nave', async ({ browser }) => {
  const { context, page } = await openOnPhone(browser)

  await holdPointer(page, 'touch-forward')
  await expect.poll(() => flightNumber(page, 'data-speed')).toBeGreaterThan(0.3)
  await page.mouse.up()

  await holdPointer(page, 'touch-turbo')
  await expect(page.getByTestId('flight-state')).toHaveAttribute('data-turbo', 'true')
  await page.mouse.up()
  await expect(page.getByTestId('flight-state')).toHaveAttribute('data-turbo', 'false')

  const heading = await flightNumber(page, 'data-heading')
  await holdPointer(page, 'touch-joystick', { x: -60, y: 0 })
  await expect.poll(() => flightNumber(page, 'data-heading')).toBeGreaterThan(heading + 0.1)
  await page.mouse.up()

  await holdPointer(page, 'touch-reverse')
  const speedBeforeBrake = await flightNumber(page, 'data-speed')
  await expect.poll(() => flightNumber(page, 'data-speed')).toBeLessThan(speedBeforeBrake)
  await page.mouse.up()

  await page.getByRole('button', { name: 'Pausar' }).tap()
  await expect(page.locator('[data-app-state="pause"]')).toBeVisible()
  await expect(page.getByTestId('touch-controls')).toBeHidden()

  await context.close()
})

test('en vertical pide girar el móvil', async ({ browser }) => {
  const { context, page } = await openOnPhone(browser, { width: 390, height: 844 })

  await expect(page.getByText('Gira el móvil en horizontal')).toBeVisible()

  await context.close()
})
