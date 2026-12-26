// The product as a person uses it, with real transactions.
import { expect, test, type Page } from '@playwright/test';

const card = (page: Page, name: string | RegExp) => page.getByRole('article', { name });
const shares = (page: Page, name: string | RegExp) => card(page, name).getByTestId('shares');
const cash = (page: Page, name: string | RegExp) => card(page, name).getByTestId('cash');

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function startDemo(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Start the demo' }).click();
  await expect(card(page, 'Ben').getByRole('button', { name: /^Sell/ })).toBeEnabled({
    timeout: 200_000,
  });
}

test('Ben sells, Reset replays it, and Ben buys', async ({ page }) => {
  await page.goto('/');
  await startDemo(page);

  await expect(
    page.getByRole('heading', { name: /Asha’s price: \$1 a share, \$500 locked/ }),
  ).toBeVisible();
  await expect(shares(page, 'Asha')).toHaveText('500');
  await expect(shares(page, 'Ben')).toHaveText('500');
  await expect(cash(page, 'Asha')).toHaveText('$0');
  await expect(cash(page, 'Ben')).toHaveText('$600');
  await expect(page.getByText(/Demo deadline \(5 minutes\)/)).toBeVisible();

  await card(page, 'Ben').getByRole('button', { name: /^Sell/ }).click();
  await expect(page.getByRole('heading', { name: 'Ben sold' })).toBeVisible();
  await expect(shares(page, 'Asha')).toHaveText('1,000');
  await expect(shares(page, 'Ben')).toHaveText('0');
  await expect(cash(page, 'Ben')).toHaveText('$1,100');
  await expect(
    page
      .getByRole('link', { name: /See the one transaction/ })
      .or(page.locator('.banner code[data-tx]')),
  ).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ben sold' })).toBeVisible();

  await page.getByRole('button', { name: 'Reset and replay' }).click();
  await expect(card(page, 'Ben').getByRole('button', { name: /^Buy/ })).toBeEnabled({
    timeout: 200_000,
  });
  await expect(cash(page, 'Ben')).toHaveText('$600');
  await card(page, 'Ben').getByRole('button', { name: /^Buy/ }).click();
  await expect(page.getByRole('heading', { name: 'Ben bought' })).toBeVisible();
  await expect(shares(page, 'Ben')).toHaveText('1,000');
  await expect(shares(page, 'Asha')).toHaveText('0');
  await expect(cash(page, 'Ben')).toHaveText('$100');
  await expect(cash(page, 'Asha')).toHaveText('$1,000');
});

test('60/40: Ben is short, a third account backs them, and Ben buys', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('600 / 400 shares').check();
  await page.getByLabel('Ben is short, and a third account can back them').check();
  await startDemo(page);

  const buy = card(page, 'Ben').getByRole('button', { name: /^Buy/ });
  await expect(buy).toBeDisabled();
  await expect(cash(page, 'Ben')).toHaveText('$120');
  await page.getByRole('button', { name: 'Chen backs Ben with $480' }).click();
  await expect(page.getByText('$480 of $600 is backed.')).toBeVisible();
  // Ben's own $120 covers the rest, so the page must not go on asking for money.
  await expect(page.getByText('Ben can now afford to buy.')).toBeVisible();
  await expect(page.getByLabel('Backing amount')).toBeHidden();
  await expect(buy).toBeEnabled();
  await buy.click();

  await expect(page.getByRole('heading', { name: 'Ben bought' })).toBeVisible();
  await expect(shares(page, 'Ben')).toHaveText('1,000');
  await expect(cash(page, 'Ben')).toHaveText('$0');
  await expect(cash(page, 'Asha')).toHaveText('$1,000');
});

test('silence counts as Sell, and backing that was not used goes back', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Ben is short, and a third account can back them').check();
  await page.getByLabel(/1 minute/).check();
  await startDemo(page);
  await page.getByRole('button', { name: 'Chen backs Ben with $400' }).click();
  await expect(page.getByText('$400 of $500 is backed.')).toBeVisible();

  // Nobody answers. The page offers the one thing left, to whoever wants to do it.
  await card(page, 'Asha').getByRole('button', { name: 'Submit the sale' }).click({
    timeout: 120_000,
  });
  await expect(
    page.getByRole('heading', { name: 'No answer by the deadline: it counted as Sell' }),
  ).toBeVisible();
  await expect(shares(page, 'Asha')).toHaveText('1,000');
  await expect(cash(page, 'Ben')).toHaveText('$600');

  await page.getByRole('button', { name: 'Return $400 to Chen' }).click();
  await expect(page.getByRole('button', { name: 'Return $400 to Chen' })).toBeHidden();
});

/** A founder in their own browser: a new test key, funded, holding shares and test dollars. */
async function newFounder(page: Page): Promise<string> {
  await page.goto('/#/mine');
  await page.getByRole('button', { name: 'New test key' }).click();
  const address = page.getByTestId('my-address');
  await expect(address).toBeVisible();
  await page.getByRole('button', { name: 'Get test tokens' }).click();
  await expect(page.getByTestId('my-holdings')).toHaveText(
    'Holds 500 test shares and $1,000 in test dollars.',
  );
  return (await address.textContent())!;
}

test('two founders, each in their own browser, create, sign, unwind and deal', async ({
  page,
  browser,
}) => {
  const other = await browser.newContext();
  const second = await other.newPage();
  second.on('pageerror', (error) => errors.push(error.message));
  const [, founderB] = await Promise.all([newFounder(page), newFounder(second)]);
  const mine = /^You/;

  /** A proposes 100 shares each and B signs, both through the page. */
  async function agree(): Promise<void> {
    await page.goto('/#/mine');
    await page.getByLabel('Your co-founder’s address').fill(founderB);
    await page.getByLabel('Your shares').fill('100');
    await page.getByLabel('Their shares').fill('100');
    await page
      .getByLabel('Time to answer a price')
      .selectOption({ label: '5 minutes (demo only)' });
    await page.getByRole('button', { name: 'Propose and deposit 100 shares' }).click();
    await expect(page).toHaveURL(/#\/a\/\d+/);
    await second.goto(page.url());
  }

  // Terms that are never signed can be cancelled.
  await agree();
  await card(page, mine)
    .getByRole('button', { name: /Cancel and take my shares/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Cancelled before signing' })).toBeVisible();

  // Signed terms can be unwound only by both.
  await agree();
  await card(second, mine).getByRole('button', { name: 'Sign and deposit 100 shares' }).click();
  await expect(
    second.getByRole('heading', { name: 'Both sets of shares are locked in' }),
  ).toBeVisible();
  await card(page, mine)
    .getByRole('button', { name: /^Agree to unwind/ })
    .click();
  await card(second, mine)
    .getByRole('button', { name: /^Agree to unwind/ })
    .click();
  await expect(second.getByRole('heading', { name: 'Unwound by both' })).toBeVisible();
  await expect(shares(second, mine)).toHaveText('500');

  // And the clause itself: A names a price, B sells.
  await agree();
  await card(second, mine).getByRole('button', { name: 'Sign and deposit 100 shares' }).click();
  await card(page, mine)
    .getByLabel(/price per share/)
    .fill('2.50');
  await expect(card(page, mine).getByText('Locks $250.')).toBeVisible();
  await card(page, mine).getByRole('button', { name: 'Name this price' }).click();
  await card(second, mine).getByRole('button', { name: /^Sell/ }).click();
  await expect(second.getByRole('heading', { name: 'You (Test key 1) sold' })).toBeVisible();
  await expect(shares(second, mine)).toHaveText('400');
  await expect(cash(second, mine)).toHaveText('$1,250');
  await expect(shares(page, mine)).toHaveText('600');
  // The other browser can find the transactions it did not send.
  await expect(page.locator('.history [data-tx]')).toHaveCount(4);
  await other.close();
});

test('a recorded run can be opened and checked by anyone, with no key', async ({ page }) => {
  await page.goto('/#/mine');
  await page.getByRole('link', { name: 'Buy', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ben bought' })).toBeVisible();
  await expect(shares(page, 'Ben')).toHaveText('1,000');
  const recorded = page.getByRole('region', { name: 'Recorded run' });
  await expect(recorded.locator('[data-tx]')).toHaveCount(5);
  await expect(page.getByRole('button', { name: /^(Buy|Sell|Sign)/ })).toHaveCount(0);
});
