import { expect, test } from '@playwright/test'
import { CORS, serveDesk } from './desk-mock'

test('replay opens on NGNC on Aquarius and says what Keel would have done', async ({ page }) => {
  await serveDesk(page)
  await page.goto('/#/replay')

  const detail = page.getByRole('region', { name: 'NGNC on Aquarius' })
  await expect(detail).toContainText('7.2 days, replayed with Keel')
  await expect(
    detail.getByRole('img', { name: 'Off its rate 173 hours; with Keel 9.5 hours' }),
  ).toBeVisible()
  await expect(detail).toContainText(
    'Keel would have traded 29 times, the issuer would have earned $0.06, keepers $0.0067.',
  )
  await expect(detail).toContainText('Gains assume the issuer redeems at par.')
  await expect(detail).toContainText('NGNC traded 7.3% below the naira on all Stellar markets')
  const reveal = detail.getByRole('button', { name: 'Show the replay chart' })
  if (await reveal.isVisible()) await reveal.click()
  await expect(detail.locator('canvas').first()).toBeVisible()
  await expect(page.locator('tbody tr').first()).toContainText('NGNC on Aquarius')
})

test('a coin the whole market prices far off carries the redeem-at-par caveat', async ({
  page,
}) => {
  await serveDesk(page)
  await page.goto('/#/replay')
  await page.getByRole('link', { name: 'Mykobo EURC on Aquarius' }).click()

  await expect(page).toHaveURL(/#\/replay\/aqua-mykobo-eurc-susd$/)
  const detail = page.getByRole('region', { name: 'Mykobo EURC on Aquarius' })
  await expect(detail).toContainText(
    'Mykobo EURC trades about 55% below the euro on every Stellar market, so this gain only holds if the issuer redeems at par.',
  )
  await expect(detail).toContainText('sUSD has no Reflector price')
})

test('replay says so when no replay has run yet', async ({ page }) => {
  await page.route('**/replay', (route) =>
    route.fulfill({ status: 404, json: { error: 'no replay yet' }, headers: CORS }),
  )
  await page.goto('/#/replay')
  await expect(page.getByRole('alert')).toContainText('No replay has run yet')
})
