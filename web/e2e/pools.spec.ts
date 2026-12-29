import { type Page, expect, test } from '@playwright/test'
import { REBALANCE_TX, serveTestnet } from './testnet-mock'

const actions = (page: Page) => page.getByRole('region', { name: 'Act on this pool' })

test('the pool list shows each testnet pool against its real rate and opens one', async ({
  page,
}) => {
  await serveTestnet(page)
  await page.goto('/')
  await page.getByRole('link', { name: 'Open the pools' }).click()

  const pools = page.getByRole('region', { name: 'Pools' })
  await expect(pools.getByRole('listitem')).toHaveCount(3)
  await expect(pools.getByRole('listitem').first()).toContainText('1.8% too cheap')
  await expect(pools.getByRole('listitem').nth(1)).toContainText('Fair price')
  await pools.getByRole('link', { name: 'tBRL / USDC on Aquarius' }).click()

  await expect(page).toHaveURL(/#\/pools\/tbrl-aquarius$/)
  await expect(page.getByRole('region', { name: 'Pool price' })).toContainText('0.982')
  await expect(
    page.getByRole('region', { name: 'Price history' }).locator('canvas').first(),
  ).toBeVisible()
  const log = page.getByRole('region', { name: 'Keeper trades' })
  await expect(log).toContainText('Bought 75.77 tBRL for 13.23 USDC')
  await expect(log.getByRole('link', { name: '90ad15...b5761' })).toHaveAttribute(
    'href',
    `https://testnet.soroscan.io/tx/${REBALANCE_TX}`,
  )
  await expect(page.getByRole('region', { name: 'Treasury' })).toContainText('939.70 USDC')
})

test('the repair card shows what a keeper would earn before asking for an account', async ({
  page,
}) => {
  await serveTestnet(page)
  await page.goto('/#/pools/tbrl-aquarius')

  const card = actions(page)
  await expect(card).toContainText('Price now')
  await expect(card).toContainText(/Your reward0\.\d+ tBRL/)
  await card.getByRole('button', { name: 'Connect to repair' }).click()
  const panel = page.getByRole('dialog', { name: 'Connect to testnet' })
  await expect(panel.getByRole('button', { name: 'Choose a wallet' })).toBeEnabled()
  await panel.getByRole('button', { name: 'Create a test account' }).click()
  await expect(page.getByRole('dialog', { name: 'Test account' })).toBeVisible()
})

test('a trade shows where it leaves the price', async ({ page }) => {
  await serveTestnet(page)
  await page.goto('/#/pools/tbrl-soroswap')

  const card = actions(page)
  await expect(card).toContainText('This pool is fairly priced')
  await card.getByRole('button', { name: 'Move the price with a trade' }).click()
  await expect(card).toContainText('Price after1.025')
  await expect(card).toContainText('Any keeper may repair it')
  await card.getByLabel('You pay').fill('1')
  await expect(card).toContainText('Keel waits')
})

test('the wallet picker lists Varial under its new name', async ({ page }) => {
  await serveTestnet(page)
  await page.goto('/#/pools')
  await page.getByRole('button', { name: 'Connect wallet' }).click()
  await page.getByRole('button', { name: 'Choose a wallet' }).click()
  await expect(page.getByText('Varial', { exact: true })).toBeVisible()
})

test('a pool says keepers wait while the Reflector rate is stale', async ({ page }) => {
  await serveTestnet(page, { statusError: 1208 })
  await page.goto('/#/pools/eurc-aquarius')

  await expect(page.getByRole('heading', { level: 1, name: 'EURC / USDC' })).toBeVisible()
  await expect(page.getByRole('status').first()).toContainText(
    'Keepers paused. The Reflector rate is more than 15 minutes old, so keepers wait.',
  )
  await expect(page.getByRole('region', { name: 'Keeper trades' })).toContainText(
    'No keeper trades on this pool yet',
  )
})
