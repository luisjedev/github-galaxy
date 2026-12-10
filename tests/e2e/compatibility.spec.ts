import { expect, test } from '@playwright/test'

test('un navegador sin WebGL recibe una explicación comprensible', async ({ page }) => {
  await page.addInitScript(() => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      contextId: string,
      ...args: unknown[]
    ) {
      if (contextId === 'webgl' || contextId === 'webgl2' || contextId === 'experimental-webgl') {
        return null
      }

      return originalGetContext.call(this, contextId as '2d', ...args)
    } as typeof HTMLCanvasElement.prototype.getContext
  })

  await page.goto('/')

  await expect(page.getByRole('alert')).toContainText('WebGL no está disponible')
  await expect(page.getByText(/actualiza tu navegador o activa la aceleración gráfica/i)).toBeVisible()
  await expect(page.getByRole('button')).toHaveCount(0)
})
