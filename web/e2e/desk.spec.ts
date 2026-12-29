import { expect, test } from '@playwright/test'
import { deskFixture } from '../src/fixtures/desk'
import { CORS, serveDesk } from './desk-mock'

test('desk scores every pool, shows each as a card with a verdict and keeps the table', async ({
  page,
}) => {
  await serveDesk(page)
  await page.goto('/#/market')

  await expect(page.getByRole('heading', { name: 'Pools', level: 1 })).toBeVisible()
  const score = page.getByRole('region', { name: 'Scoreboard' })
  await expect(score).toContainText('Off its rate7')
  await expect(score).toContainText('Fair price3')
  await expect(score).toContainText("Can't check1")

  await page.getByRole('button', { name: 'Cards', exact: true }).click()
  const off = page.getByRole('region', { name: 'Off its rate' })
  await expect(off.getByRole('button')).toHaveCount(7)
  await expect(off).toContainText('54.6% too cheap')
  await expect(off).toContainText('1 NGNC fetches 0.892 naira')
  await expect(off).toContainText('Buy $0.43')
  await expect(off.getByRole('img', { name: 'Pool price: 4.5% too pricey' })).toBeVisible()
  const fair = page.getByRole('region', { name: 'Fair price' })
  await expect(fair.getByRole('button')).toHaveCount(3)
  await expect(fair).not.toContainText('Buy')

  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await expect(page.locator('thead')).toContainText(
    'StablecoinWhere it tradesReal rateReflectorPool priceOff byCost to fixPool sizeTrades (7d)',
  )
  const rows = page.locator('tbody tr')
  await expect(rows).toHaveCount(11)
  await expect(rows.first()).toContainText('54.6% below')
  await expect(rows.first()).toContainText('Off its rate')
  await expect(rows.last()).toContainText('No real rate')
})

test('column headers explain themselves on hover', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'hover needs a pointer')
  await serveDesk(page)
  await page.goto('/#/market')
  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await page.getByRole('button', { name: 'Off by' }).hover()
  await expect(page.getByText('How far the pool price is from the real rate.')).toBeVisible()
})

test('a pool opens in the side panel with its chart and replay summary', async ({ page }) => {
  await serveDesk(page)
  await page.goto('/#/market')

  await page.getByRole('button', { name: 'NGNC on Aquarius NGNC/USDC' }).click()
  const panel = page.getByRole('dialog')
  await expect(panel.getByRole('heading', { name: 'NGNC on Aquarius' })).toBeVisible()
  await expect(panel).toContainText('10.8% below the naira')
  await expect(panel).toContainText('Off its rate')
  await expect(panel).toContainText('-1,084 bps')
  await expect(panel.locator('canvas').first()).toBeVisible()
  await expect(panel.locator('a[href*="tradingview.com"]')).toHaveCount(1)
  await expect(panel).toContainText('7.2 days, replayed')
  await expect(
    panel.getByRole('img', { name: 'Off its rate 173 hours; with Keel 9.5 hours' }),
  ).toBeVisible()
  await expect(panel.getByRole('link', { name: 'Open the replay' })).toHaveAttribute(
    'href',
    '#/replay/aqua-ngnc-usdc',
  )
  await expect(panel.getByRole('link', { name: 'CBTGLC...XXUQK' })).toHaveAttribute(
    'href',
    'https://soroscan.io/contract/CBTGLCDJ2DFOZF7C73ITBACMNX2MFCT3ETJALUSYFACKQBTKIOLXXUQK',
  )

  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
})

test('desk shows the API down state and recovers on retry', async ({ page }) => {
  let up = false
  await page.route('**/desk', (route) =>
    up
      ? route.fulfill({ json: deskFixture(new Date()), headers: CORS })
      : route.abort('connectionrefused'),
  )
  await page.goto('/#/market')

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Desk API is not answering')

  up = true
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(11)
})
