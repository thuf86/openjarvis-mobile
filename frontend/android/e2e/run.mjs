// Drives the release-mode app on a connected device or emulator.
//
//   node android/e2e/run.mjs path/to/app-e2e.apk OUTPUT_DIR
//
// Needs `jarvis mobile` on this machine (JARVIS_KEY holds its key) and
// `npm i --no-save playwright`. Downloads a real 530 MB model on the device.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { _android as android } from 'playwright';

const [apk, out = 'e2e-out'] = process.argv.slice(2);
const PKG = 'ai.openjarvis.mobile';
const MODEL = 'Qwen3.5-0.8B-Q4_K_M';
mkdirSync(out, { recursive: true });

const adb = (...args) => execFileSync('adb', args, { maxBuffer: 1 << 28 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
let page;

async function open() {
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  const [device] = await android.devices();
  device.setDefaultTimeout(60000);
  const view = await device.webView({ pkg: PKG });
  page = await view.page();
  page.setDefaultTimeout(30000);
}
const shot = (name) => writeFileSync(`${out}/${name}.png`, adb('exec-out', 'screencap', '-p'));

async function step(name, action) {
  const started = Date.now();
  try {
    const detail = await action();
    console.log(`ok   ${name} (${((Date.now() - started) / 1000).toFixed(1)}s) ${detail ?? ''}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}: ${String(error.message).split('\n').slice(0, 6).join(' | ')}`);
  }
  await sleep(500);
  shot(name.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
}
const send = async (text) => {
  await page.fill('textarea', text);
  await page.click('button[aria-label="Enviar mensagem"]');
};
const lastReply = () => page.locator('.prose').last().innerText();
const finished = (timeout) => page.waitForFunction(
  () => !document.querySelector('button[title="Parar geração"]') && document.querySelector('textarea:not([disabled])'),
  null, { timeout },
);

adb('install', '-r', apk);
adb('logcat', '-c');
await open();

await step('01 welcome', async () => {
  await page.waitForSelector('text=Boas-vindas ao OpenJarvis');
  return page.evaluate(() => navigator.userAgent.match(/Chrome\/\S+/)[0]);
});
await step('02 device screen', async () => {
  await page.click('text=Usar só este celular');
  await page.waitForSelector('text=Recomendados');
  return page.locator('text=/Memória: /').innerText();
});
await step('03 download starts', async () => {
  await page.uncheck('input[type=checkbox]');
  await page.click('button[aria-label*="Qwen3.5-0.8B"]');
  await page.waitForSelector('text=/\\d+% ·/', { timeout: 90000 });
});
await step('04 download finishes', async () => {
  await page.waitForSelector('button:text-is("Conversar")', { timeout: 900000 });
  await page.click('button:text-is("Conversar")');
  await page.waitForSelector(`header >> text=${MODEL}`);
});
await step('05 answers offline', async () => {
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable');
  try {
    await send('Qual é a capital do Brasil? Responda em uma frase.');
    await page.waitForSelector('.prose', { timeout: 240000 });
    await finished(300000);
    const reply = await lastReply();
    if (!/Bras[ií]lia/i.test(reply)) throw new Error(`unexpected reply: ${reply}`);
    return reply.slice(0, 160);
  } finally {
    adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable');
  }
});
await step('06 remembers the conversation', async () => {
  await send('Repita só o nome da cidade que você acabou de dizer.');
  await sleep(1500);
  await finished(300000);
  const reply = await lastReply();
  if (!/Bras[ií]lia/i.test(reply)) throw new Error(`unexpected reply: ${reply}`);
  return reply.slice(0, 160);
});
await step('07 stops when asked', async () => {
  await send('Escreva um texto bem longo sobre a história do Brasil.');
  await page.click('button[title="Parar geração"]', { timeout: 120000 });
  await finished(15000);
});
await step('08 keyboard keeps the input visible', async () => {
  const box = await page.locator('textarea').boundingBox();
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  adb('shell', 'input', 'tap', String(Math.round((box.x + 40) * ratio)), String(Math.round((box.y + 60) * ratio)));
  await sleep(2500);
  const view = await page.evaluate(() => {
    const r = document.querySelector('textarea').getBoundingClientRect();
    return { bottom: r.bottom, height: window.innerHeight, tabs: !!document.querySelector('nav[aria-label="Navegação principal"]') };
  });
  if (view.bottom > view.height) throw new Error(JSON.stringify(view));
  return JSON.stringify(view);
});
await step('09 back closes the keyboard then minimises', async () => {
  adb('shell', 'input', 'keyevent', 'BACK');
  await sleep(1000);
});
await step('10 wrong key is explained', async () => {
  await page.click('nav >> text=Agentes');
  await page.click('main >> button:text-is("Conectar")');
  await page.click('text=Digitar endereço');
  await page.fill('input[type=url]', '10.0.2.2:8000');
  await page.fill('input[type=password]', 'wrong');
  await page.locator('button:text-is("Conectar")').click();
  await page.waitForSelector('text=recusou a chave');
});
await step('11 connects over plain HTTP', async () => {
  await page.fill('input[type=password]', process.env.JARVIS_KEY);
  await page.locator('button:text-is("Conectar")').click();
  await page.waitForSelector('textarea[placeholder*="Mensagem"]');
});
await step('12 chats with the computer', async () => {
  await page.click(`header >> text=${MODEL}`);
  await page.click('text=qwen3.5:4b');
  await page.click('button[aria-label="Nova conversa"]');
  await send('Resuma meu dia');
  await page.waitForSelector('text=Revisar o relatório', { timeout: 60000 });
});
await step('13 agents', async () => {
  await page.click('nav >> text=Agentes');
  await page.waitForSelector('text=Nenhum agente ainda');
});
await step('14 sources', async () => {
  await page.click('nav >> text=Fontes');
  await page.waitForSelector('text=Hacker News');
});
await step('15 dashboard', async () => {
  await page.click('nav >> text=Painel');
  await page.waitForSelector('text=Monitor de energia');
});
await step('16 settings', async () => {
  await page.click('nav >> text=Ajustes');
  await page.waitForSelector('text=Idioma');
});
await step('17 state survives a restart', async () => {
  adb('shell', 'am', 'force-stop', PKG);
  await sleep(1500);
  await open();
  await page.waitForSelector('header >> text=qwen3.5:4b', { timeout: 60000 });
});
await step('18 finds other models', async () => {
  await page.click('button[aria-label="Abrir menu"]');
  await page.click('aside >> text=Modelos no celular');
  await page.fill('input[type=search]', 'Qwen3.5 0.8B uncensored');
  await page.click('button[aria-label="Buscar"]');
  await page.waitForSelector('button[aria-expanded]', { timeout: 60000 });
  await page.locator('button[aria-expanded]').first().click();
  await page.waitForSelector('button[aria-label^="Baixar "]');
  await page.locator('button[aria-expanded]').first().scrollIntoViewIfNeeded();
  return `${await page.locator('button[aria-expanded]').count()} repositories`;
});
await step('19 deletes a model', async () => {
  const remove = page.locator(`button[aria-label="Excluir ${MODEL}.gguf"]`);
  await remove.click();
  await remove.click();
  await remove.waitFor({ state: 'detached' });
});

const log = adb('logcat', '-d').toString();
writeFileSync(`${out}/logcat.txt`, log);
const crash = log.split('\n').filter((l) => /FATAL EXCEPTION|Fatal signal|ANR in ai\.openjarvis/.test(l));
if (crash.length) { failures++; console.log('CRASH', crash.slice(0, 5)); }
console.log(failures ? `${failures} FAILURES` : 'ALL OK');
process.exit(failures ? 1 : 0);
