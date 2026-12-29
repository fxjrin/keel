import { expect, test } from '@playwright/test'
import { serveTestnet } from './testnet-mock'

test('an issuer reads the rules in words while choosing them', async ({ page }) => {
  await serveTestnet(page)
  await page.goto('/')
  await page.getByRole('link', { name: 'Protect a coin' }).click()
  await expect(page).toHaveURL(/#\/issuer$/)

  await page.getByLabel('Daily budget').fill('80')
  await page.getByRole('group', { name: 'Allowed drift' }).getByText('1%').click()
  const review = page.getByRole('region', { name: 'Review' })
  await expect(review).toContainText('up to 80 USDC a day')
  await expect(review).toContainText('within 1% of the real rate (2% on weekends)')
  await expect(
    page.getByRole('group', { name: 'Keeper reward' }).getByRole('button', { name: '20%' }),
  ).toBeDisabled()

  await page.getByLabel('Largest trade').fill('90')
  await expect(review).toContainText('One trade cannot be larger than the daily budget.')
  await review.getByRole('button', { name: 'Connect to sign' }).click()
  await expect(page.getByRole('dialog', { name: 'Connect to testnet' })).toBeVisible()
})

test('mandate page states each mandate in one sentence', async ({ page }) => {
  await serveTestnet(page)
  await page.goto('/#/rules')

  await expect(page.getByRole('heading', { name: 'For issuers' })).toBeVisible()
  await expect(
    page.getByText(
      'Keel may spend up to 500 USDC a day, at most 50 USDC per trade, to keep tBRL within 0.5% of the real rate (1% on weekends), on these two pools; keepers get 20% of the gain, at most 1 USDC per trade.',
    ),
  ).toBeVisible()
  await expect(
    page.getByText(
      'Keel may spend up to 2 USDC a day, at most 0.5 USDC per trade, to keep EURC within 0.5% of the real rate (1% on weekends), on this pool; keepers get 10% of the gain, at most 0.01 USDC per trade.',
    ),
  ).toBeVisible()
  await expect(
    page.getByText('Reflector EUR / Reflector USDC, checked against Reflector EURC'),
  ).toBeVisible()
})
