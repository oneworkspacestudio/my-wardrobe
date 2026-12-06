import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {mkdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

const origin = process.env.WARDROBE_TEST_ORIGIN ?? 'http://localhost:19051/';
const out = process.env.WARDROBE_TEST_OUTPUT;
if (out) await mkdir(out, {recursive: true});
const browser = await chromium.launch({channel: 'chrome', headless: true});
const page = await browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
page.setDefaultTimeout(12000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const endpoint = path => new URL(path, origin).href;

try {
  await page.goto(origin);
  await page.getByRole('button', {name: 'Local preview sign-in'}).click();
  await page.getByLabel('Email').fill('wardrobe@example.test');
  await page.getByLabel('Password', {exact:true}).fill('Synthetic-Wardrobe-Only-5832');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await page.getByRole('button', {name: 'Add garment'}).waitFor();
  if (out) await page.screenshot({path: out + '/empty-mobile.png', fullPage:true});

  const picture = async (kind, color) => Buffer.from(await page.evaluate(({kind,color}) => {
    const c = document.createElement('canvas');
    c.width = 500; c.height = 500;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#eae9e2'; ctx.fillRect(0, 0, 500, 500);
    ctx.fillStyle = color;
    const path = kind === 'top'
      ? 'M135 105L205 75Q250 145 295 75L365 105 425 197 355 236 335 201 343 411 157 411 165 201 145 236 75 197Z'
      : 'M158 80H342L367 182 346 435H272L250 220 228 435H154L133 182Z';
    ctx.fill(new Path2D(path));
    return c.toDataURL('image/jpeg', .9).split(',')[1];
  }, {kind,color}), 'base64');

  await page.getByRole('button', {name: 'Add garment'}).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').first().setInputFiles({name: 'synthetic-shirt.jpg', mimeType: 'image/jpeg', buffer: await picture('top','#426854')});
  await dialog.getByLabel('Garment type').selectOption('tshirt');
  await dialog.getByLabel('Name or description').fill('Olive T-shirt');
  await dialog.getByRole('button', {name: 'Save & add another'}).click();
  await dialog.getByText('1 saved. Ready for the next photo.').waitFor();
  assert.equal(await dialog.getByLabel('Garment type').inputValue(), 'tshirt');
  await dialog.locator('input[type=file]').first().setInputFiles({name: 'synthetic-jeans.jpg', mimeType: 'image/jpeg', buffer: await picture('bottom','#44597a')});
  await dialog.getByLabel('Garment type').selectOption('jeans');
  await dialog.getByLabel('Name or description').fill('Indigo jeans');
  await dialog.getByRole('button', {name: 'Save garment', exact: true}).click();
  await page.getByText('2 garments', {exact: true}).waitFor();
  await page.getByRole('button',{name: 'Tops',exact: true}).click();
  await page.getByText('Indigo jeans', {exact:true}).waitFor({state:'hidden'});
  await page.getByRole('button',{name: 'All',exact: true}).click();
  await page.getByRole('searchbox').fill('indigo');
  await page.getByText('Olive T-shirt', {exact:true}).waitFor({state:'hidden'});
  await page.getByRole('searchbox').fill('');

  const me = await (await page.request.get(endpoint('api/me'))).json();
  const accountHeaders = {'Origin': new URL(origin).origin, 'X-CSRF-Token': me.csrf, 'X-Workspace-Expected-Account': me.user.id};
  const state = async () => (await page.request.get(endpoint('api/wardrobe'))).json();
  let saved;
  for (let i = 0; i < 12; i++) {
    saved = await state();
    if (saved.garments.every(g => g.scan === 'ready')) break;
    await delay(250);
  }
  assert.equal(saved.garments.length, 2);
  assert.ok(saved.garments.every(g => g.scan === 'ready'));
  const shirt = saved.garments.find(g => g.kind === 'tshirt');
  const jeans = saved.garments.find(g => g.kind === 'jeans');
  const photo = endpoint('api/garments/' + shirt.id + '/photo');
  assert.equal((await page.request.get(photo)).status(), 200);
  const anonymous = await browser.newContext();
  assert.equal((await anonymous.request.get(photo)).status(), 401);
  assert.equal((await page.request.put(endpoint('api/outfit'), {data: saved.outfit})).status(), 403);
  const guestCreate = await page.request.post(endpoint('api/local-users'), {
    headers: accountHeaders, data: {email:'guest@example.test', password:'Synthetic-Guest-Wardrobe-5829'},
  });
  assert.equal(guestCreate.status(), 201, await guestCreate.text());
  const guestLogin = await anonymous.request.post(endpoint('api/login'), {
    headers: {Origin: new URL(origin).origin}, data:{email:'guest@example.test',password:'Synthetic-Guest-Wardrobe-5829'},
  });
  assert.equal(guestLogin.status(), 200, await guestLogin.text());
  assert.equal((await anonymous.request.get(photo)).status(), 404);
  assert.equal((await (await anonymous.request.get(endpoint('api/wardrobe'))).json()).garments.length, 0);

  if (out) await page.screenshot({path: out + '/wardrobe-mobile.png', fullPage:true});
  await page.getByRole('button', {name:'Fitting room'}).click();
  await page.getByLabel('Top', {exact:true}).selectOption(shirt.id);
  await page.getByLabel('Bottom', {exact:true}).selectOption(jeans.id);
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/outfit') && r.request().method() === 'PUT'), page.getByLabel('Avatar skin tone').selectOption('deep')]);
  assert.equal(await page.locator('.avatar-stage svg > g').count(), 2);
  assert.equal((await state()).outfit.tone,'deep');
  if (out) await page.screenshot({path: out + '/fitting-mobile.png', fullPage:true});
  await page.reload();
  await page.getByRole('button', {name:'Fitting room'}).click();
  assert.equal(await page.getByLabel('Top', {exact:true}).inputValue(), shirt.id);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({width, height: 900});
    await page.getByRole('button', {name: 'Wardrobe', exact: true}).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at '+width);
  }
  if (out) await page.screenshot({path: out + '/wardrobe-desktop.png', fullPage:true});
  await page.locator('.garment-card').filter({hasText: 'Olive T-shirt'}).click();
  await dialog.getByRole('button', {name: 'Remove', exact:true}).click();
  await dialog.getByRole('button', {name: 'Remove garment'}).click();
  await page.getByText('1 garment', {exact:true}).waitFor();
  assert.equal((await state()).outfit.top, '');
  assert.equal((await page.request.get(photo)).status(), 404);
  assert.deepEqual(errors, []);
  console.log('Native Wardrobe checks passed: repeat capture, queue, filters, persisted avatar, access isolation, delete and mobile layout.');
} finally {
  await browser.close();
}
