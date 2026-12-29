import { expect, test } from '@playwright/test'
import { serveDesk } from './desk-mock'
import { REBALANCE_TX, serveTestnet } from './testnet-mock'

test('the front page shows the drifting pool first and then what Keel would have held', async ({
  page,
}) => {
  await serveDesk(page)
  await page.goto('/')

  const story = page.getByRole('region', { name: /1 NGNC should fetch 1 naira/ })
  await expect(story.getByRole('heading', { level: 1 })).toContainText('as little as 0.85')
  await story.getByRole('button', { name: 'As it was' }).click()
  await expect(story).toContainText('Off its real rate for 301 hours of 301')
  await story.getByRole('button', { name: 'With Keel' }).click()
  await expect(story).toContainText('Off its real rate for 30 hours of 301')
  await expect(story.getByRole('img', { name: /never below 0\.\d+ with Keel/ })).toBeVisible()
  await expect(story).toContainText('54 trades worth $3.61 together')
})

test('the front page shows the real testnet repair and lets the reader try each trick', async ({
  page,
}) => {
  await serveDesk(page)
  await page.goto('/')

  await expect(page.getByText('75.77 tBRL for 13.23 USDC')).toBeVisible()
  await expect(page.getByRole('link', { name: '90ad15...b5761' })).toHaveAttribute(
    'href',
    `https://testnet.soroscan.io/tx/${REBALANCE_TX}`,
  )

  await expect(page.getByRole('link', { name: '552593...3ba27' })).toHaveAttribute(
    'href',
    'https://soroscan.io/tx/5525934768546652a94dc66b771125980a9ecb071ee9c38cfaed125cfb13ba27',
  )

  await expect(page.getByRole('link', { name: '639d20...18e7f' })).toBeVisible()
  await page.getByRole('button', { name: /Overpay on purpose/ }).click()
  await expect(page.getByText('ExecutionOutsideBand')).toBeVisible()
  await expect(page.getByRole('link', { name: '138738...e2026' })).toBeVisible()
})

test('the front page lists live mainnet pools and links to all of them', async ({ page }) => {
  await serveDesk(page)
  await page.goto('/')

  await expect(page.getByText('7 of 11 pools pay more or less')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Mainnet pools' }).getByRole('listitem')).toHaveCount(
    5,
  )
  await page.getByRole('link', { name: 'See all 11 pools' }).click()
  await expect(page).toHaveURL(/#\/market$/)
})

test('the story and the refusals need no service behind them', async ({ page }) => {
  await page.route('**/desk', (route) => route.abort('connectionrefused'))
  await page.route('**/replay', (route) => route.abort('connectionrefused'))
  await page.goto('/')

  await expect(page.getByText('54 trades')).toBeVisible()
  await expect(page.getByText('The contract answered')).toBeVisible()
})

test('the main menu reaches every page and marks the pools for both networks', async ({ page }) => {
  await serveDesk(page)
  await serveTestnet(page)
  await page.goto('/#/market')
  const menu = page.getByRole('navigation', { name: 'Main' }).filter({ visible: true })
  await expect(menu.getByRole('link', { name: 'Pools' })).toHaveAttribute('aria-current', 'page')
  await menu.getByRole('link', { name: 'For issuers' }).click()
  await expect(page).toHaveURL(/#\/issuer$/)
  await menu.getByRole('link', { name: 'Replay' }).click()
  await expect(page).toHaveURL(/#\/replay$/)
  await menu.getByRole('link', { name: 'Overview' }).click()
  await expect(page).toHaveURL(/#\/$/)
})
