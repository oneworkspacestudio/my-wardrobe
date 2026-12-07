import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {mkdir} from 'node:fs/promises';

const origin = process.env.WARDROBE_TEST_ORIGIN ?? 'http://localhost:19051/';
const out = process.env.WARDROBE_TEST_OUTPUT;
if (out) await mkdir(out, {recursive: true});
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
const page = await context.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const endpoint = path => new URL(path, origin).href;

async function login() {
  await page.goto(origin);
  await page.getByRole('button', {name: 'Local preview sign-in'}).click();
  await page.getByLabel('Email').fill('wardrobe@example.test');
  await page.getByLabel('Password').fill('Synthetic-Wardrobe-Only-5832');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await page.getByRole('button', {name: 'Add garment'}).waitFor();
}

async function readWardrobe() {
  return (await page.request.get(endpoint('api/wardrobe'))).json();
}

async function toggleCutouts(value) {
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  const toggle = page.getByRole('checkbox', {name: 'Use photo cutouts'});
  const [saved] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/preferences') && r.request().method() === 'PUT'),
    toggle.click(),
  ]);
  assert.equal(saved.status(), 200, await saved.text());
  await page.waitForFunction(expected => {
    const box = document.querySelector('.settings-cards input[type=checkbox]');
    return box && box.checked === expected && !box.disabled;
  }, value);
}

async function verifyMask(id, expectedHeight, pixel) {
  const result = await page.evaluate(async ({url, pixel}) => {
    const response = await fetch(url);
    const image = await createImageBitmap(await response.blob());
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    return [response.status, image.width, image.height, ctx.getImageData(0, 0, 1, 1).data[3],
      ctx.getImageData(pixel[0], pixel[1], 1, 1).data[3]];
  }, {url:pathFor(id), pixel});
  assert.deepEqual(result, [200, 880, expectedHeight, 0, 255]);
}
const pathFor = id => endpoint('api/garments/' + id + '/photo?variant=cutout');

try {
  await login();
  const before = await readWardrobe();
  const existing = before.garments.find(item => item.name === 'Indigo jeans');
  assert(existing && !existing.hasCutout, 'A preview.1 garment should be retained without a cutout');
  assert.equal(before.photoCutouts, false);
  await toggleCutouts(true);

  await page.getByRole('button', {name: 'Wardrobe', exact: true}).click();
  await page.getByRole('button', {name: 'Add garment'}).click();
  const dialog = page.getByRole('dialog', {name: 'Add garment'});
  await dialog.getByLabel('Garment type').selectOption('tshirt');
  await dialog.getByLabel('Name or description').fill('Keep my capture open');
  const library = dialog.getByLabel('Photo library', {exact: true});
  assert(await library.isVisible());
  assert.equal(await library.getAttribute('accept'), null);
  assert.equal(await library.getAttribute('capture'), null);
  assert.equal(await library.evaluate(input => getComputedStyle(input).opacity), '1');
  const [cancelled] = await Promise.all([
    page.waitForEvent('filechooser'),
    library.tap({position: {x: 25, y: 20}}),
  ]);
  await cancelled.element().dispatchEvent('cancel', {bubbles: true, cancelable: false});
  await page.waitForFunction(() => document.querySelector('dialog[aria-label="Add garment"]')?.open);
  await dialog.getByText('No photo selected. Choose a file to try again.', {exact: true}).waitFor();
  assert.equal(await dialog.getByLabel('Garment type').inputValue(), 'tshirt');
  assert.equal(await dialog.getByLabel('Name or description').inputValue(), 'Keep my capture open');
  await library.setInputFiles({name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Not a photo')});
  await dialog.getByRole('alert').getByText('This device could not open that image. Try JPEG or PNG.').waitFor();
  assert.equal(await dialog.getByRole('button', {name: 'Save garment', exact: true}).isEnabled(), false);
  const [shirtPicker] = await Promise.all([
    page.waitForEvent('filechooser'),
    library.tap({position: {x: 25, y: 20}}),
  ]);
  const sample = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 280;
    canvas.height = 280;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#e9e4d9';
    ctx.fillRect(0, 0, 280, 280);
    ctx.fillStyle = '#658479';
    ctx.fill(new Path2D('M80 49L115 30Q140 75 165 30L200 49 249 98 218 126 191 105 198 246 82 246 89 105 62 126 31 98Z'));
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  await shirtPicker.setFiles({name: 'synthetic-shirt.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(sample, 'base64')});
  await dialog.getByLabel('Zoom', {exact: true}).waitFor();
  await dialog.getByRole('button', {name: 'Use cutout', exact: true}).click();
  await dialog.getByText('Photo cutout ready for the fitting room').waitFor();
  if (out) await page.screenshot({path: out + '/tshirt-from-library.png', fullPage: true});
  assert.equal(await dialog.getByLabel('Garment type').inputValue(), 'tshirt');
  assert.equal(await dialog.getByLabel('Name or description').inputValue(), 'Keep my capture open');
  await dialog.getByRole('button', {name: 'Retake cutout'}).click();
  await page.waitForFunction(() => document.querySelector('.guide-stage video')?.videoWidth > 0);
  await page.evaluate(() => {window.guideTestVideo = document.querySelector('.guide-stage video').srcObject;});
  await dialog.locator('.guide-stage svg').waitFor();
  if (out) await page.screenshot({path: out + '/guided-camera-mobile.png', fullPage:true});
  await dialog.getByRole('button', {name: 'Capture cutout', exact: true}).click();
  await dialog.getByText('Photo cutout ready for the fitting room').waitFor();
  assert.equal(await page.evaluate(() => window.guideTestVideo.getVideoTracks()[0].readyState), 'ended');
  await dialog.getByLabel('Name or description').fill('Guided T-shirt');
  await dialog.getByRole('button', {name: 'Save & add another'}).click();
  await dialog.getByText('1 saved. Ready for the next photo.').waitFor();

  await dialog.getByLabel('Garment type').selectOption('jeans');
  const pattern = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 550;
    canvas.height = 400;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#d7b47f'; ctx.fillRect(0, 0, 550, 400);
    ctx.fillStyle = '#4b6084'; ctx.fillRect(0, 0, 550, 200);
    ctx.fillStyle = '#fff'; ctx.fillRect(170, 0, 10, 400);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    library.tap({position: {x: 25, y: 20}}),
  ]);
  await picker.setFiles({
    name: 'synthetic-jeans.png', mimeType: 'image/png', buffer: Buffer.from(pattern, 'base64'),
  });
  await dialog.getByLabel('Zoom', {exact: true}).waitFor();
  await dialog.getByLabel('Zoom', {exact: true}).press('ArrowRight');
  await dialog.getByRole('button', {name: 'Use cutout', exact: true}).click();
  await dialog.getByText('Photo cutout ready for the fitting room').waitFor();
  await dialog.getByLabel('Name or description').fill('Guided jeans');
  await dialog.getByRole('button', {name: 'Save garment', exact: true}).click();
  await dialog.waitFor({state: 'hidden'});
  const after = await readWardrobe();
  const top = after.garments.find(item => item.name === 'Guided T-shirt');
  const bottom = after.garments.find(item => item.name === 'Guided jeans');
  assert(top?.hasCutout && bottom?.hasCutout);
  await verifyMask(top.id, 552, [440, 276]);
  await verifyMask(bottom.id, 640, [384, 220]);

  await page.getByRole('button', {name: 'Fitting room', exact: true}).click();
  await page.getByLabel('Top', {exact:true}).selectOption(top.id);
  await page.getByLabel('Bottom', {exact:true}).selectOption(bottom.id);
  await page.waitForFunction(() => document.querySelectorAll('.avatar-stage svg image').length === 2);
  if (out) await page.screenshot({path: out + '/fitting-photo-cutouts-mobile.png', fullPage:true});
  await page.reload();
  await page.getByRole('button', {name: 'Fitting room', exact: true}).click();
  await page.waitForFunction(() => document.querySelectorAll('.avatar-stage svg image').length === 2);

  await page.getByLabel('Bottom', {exact:true}).selectOption(existing.id);
  await page.waitForFunction(() => document.querySelectorAll('.avatar-stage svg image').length === 1);
  await toggleCutouts(false);
  await page.getByRole('button', {name: 'Fitting room', exact: true}).click();
  assert.equal(await page.locator('.avatar-stage svg image').count(), 0);
  assert.equal((await page.request.get(pathFor(top.id))).status(), 200);

  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  await page.getByLabel('OpenAI API key', {exact: true}).fill('synthetic-openai-key');
  await page.getByRole('button', {name: 'Save OpenAI key', exact: true}).click();
  await page.getByText('OpenAI key saved.', {exact: true}).waitFor();
  await page.getByLabel('DeepSeek API key', {exact: true}).fill('synthetic-deepseek-key');
  await page.getByRole('button', {name: 'Save DeepSeek key', exact: true}).click();
  await page.getByText('DeepSeek key saved.', {exact: true}).waitFor();
  await page.reload();
  const providers = await readWardrobe();
  assert(providers.aiConfigured && providers.deepseekConfigured);
  assert(!JSON.stringify(providers).includes('synthetic-deepseek-key'));

  const other = await browser.newContext();
  assert.equal((await other.request.get(pathFor(top.id))).status(), 401);
  const guestLogin = await other.request.post(endpoint('api/login'), {
    headers: {Origin: new URL(origin).origin},
    data: {email: 'guest@example.test', password: 'Synthetic-Guest-Wardrobe-5829'},
  });
  assert.equal(guestLogin.status(), 200);
  const guest = await (await other.request.get(endpoint('api/wardrobe'))).json();
  assert.equal(guest.photoCutouts, false);
  assert.equal(guest.deepseekConfigured, false);
  assert.equal(guest.aiConfigured, false);
  assert.equal((await other.request.get(pathFor(top.id))).status(), 404);
  await other.close();

  await page.getByRole('button', {name: 'Wardrobe', exact: true}).click();
  await page.getByRole('button', {name: 'Add garment', exact: true}).click();
  assert.equal(await dialog.getByRole('checkbox', {name: /Describe photo with DeepSeek/}).isChecked(), false);
  await dialog.getByRole('button', {name: 'Close', exact: true}).click();
  await page.locator('.garment-card').filter({hasText: 'Guided T-shirt'}).click();
  const detail = page.getByRole('dialog');
  await detail.getByRole('button', {name: 'Describe photo with DeepSeek', exact: true}).waitFor();
  await detail.getByRole('button', {name: 'Remove', exact: true}).click();
  await detail.getByRole('button', {name: 'Remove garment'}).click();
  await detail.waitFor({state: 'hidden'});
  assert.equal((await page.request.get(pathFor(top.id))).status(), 404);
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  await page.getByRole('button', {name: 'Remove DeepSeek key', exact: true}).click();
  await page.getByText('DeepSeek key removed.', {exact: true}).waitFor();
  const remaining = await readWardrobe();
  assert(remaining.aiConfigured && !remaining.deepseekConfigured);
  if (out) await page.screenshot({path: out + '/provider-settings-mobile.png', fullPage: true});
  assert.deepEqual(errors, []);
  console.log('Photo library tap and cancellation, guided cutouts, older garments, avatar, separate provider settings, isolation and removal passed.');
} finally {
  await browser.close();
}
