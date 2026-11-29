import { expect, test, type Locator, type Page } from '@playwright/test';
import { emptyProject } from '../../src/domain/model';

/**
 * #212: as janelas de critérios mantêm caixa, abas e rodapé ao trocar de aba,
 * cabem sem rolagem nos tamanhos usuais e, em telas menores, rolam só no corpo.
 * Defina ARMSTRUCT_CAPTURE_DIR para gravar capturas de referência.
 */
const captureDir = process.env.ARMSTRUCT_CAPTURE_DIR;

const dialogs = [
  {
    name: 'estribo',
    button: 'Critérios do estribo',
    tabs: ['Forma', 'Distribuição', 'Representação'],
  },
  {
    name: 'helicoidal',
    button: 'Critérios do helicoidal',
    tabs: ['Peça', 'Trecho', 'Quantidade', 'Representação'],
  },
  {
    name: 'grampo-viga',
    button: 'Critérios do grampo de viga',
    tabs: ['Peça', 'Quantidade', 'Representação'],
  },
  {
    name: 'telas',
    button: 'Critérios de telas',
    tabs: ['Tela', 'Paginação', 'Representação'],
  },
] as const;

async function openArmatures(page: Page) {
  await page.goto('/');
  await expect(page.locator('.busy-overlay')).toHaveCount(0);
  await page.getByTestId('project-input').setInputFiles({
    name: 'criterios.armstruct.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(emptyProject())),
  });
  await page.getByRole('tab', { name: 'Armaduras', exact: true }).click();
}

async function openDialog(page: Page, button: string) {
  await page.getByRole('button', { name: button, exact: true }).click();
  const dialog = page.locator('dialog.stirrup-dialog[open]');
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Geometry of the box, tabs and footer, plus scroll state of the body. */
function layout(dialog: Locator) {
  return dialog.evaluate((el) => {
    const rect = (selector: string) => {
      const r = el.querySelector(selector)!.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map((n) => Math.round(n));
    };
    const box = el.getBoundingClientRect();
    const body = el.querySelector('.stirrup-dialog-body') as HTMLElement;
    return {
      box: [box.x, box.y, box.width, box.height].map((n) => Math.round(n)),
      tabs: rect('.stirrup-tabs'),
      footer: rect('.dialog-actions'),
      bodyScrollsY: body.scrollHeight > body.clientHeight + 1,
      bodyScrollsX: body.scrollWidth > body.clientWidth + 1,
      dialogScrolls: el.scrollHeight > el.clientHeight + 1,
      pageScrollsX:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    };
  });
}

function tab(dialog: Locator, name: string) {
  return dialog
    .locator('.stirrup-tabs')
    .getByRole('button', { name, exact: true });
}

for (const [width, height] of [
  [1280, 720],
  [1366, 768],
] as const) {
  test(`critérios mantêm caixa e rodapé e cabem sem rolagem em ${width}×${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openArmatures(page);
    for (const spec of dialogs) {
      const dialog = await openDialog(page, spec.button);
      const first = await layout(dialog);
      expect(first.box[1]).toBeGreaterThanOrEqual(0);
      expect(first.box[1] + first.box[3]).toBeLessThanOrEqual(height);
      for (const name of [...spec.tabs.slice(1), spec.tabs[0]]) {
        await tab(dialog, name).click();
        await expect(tab(dialog, name)).toHaveAttribute('aria-pressed', 'true');
        const current = await layout(dialog);
        expect(current.box, `${spec.name} · ${name}`).toEqual(first.box);
        expect(current.tabs, `${spec.name} · ${name}`).toEqual(first.tabs);
        expect(current.footer, `${spec.name} · ${name}`).toEqual(first.footer);
        expect(current, `${spec.name} · ${name}`).toMatchObject({
          bodyScrollsY: false,
          bodyScrollsX: false,
          dialogScrolls: false,
          pageScrollsX: false,
        });
        if (captureDir)
          await dialog.screenshot({
            path: `${captureDir}/${spec.name}-${width}x${height}-${name
              .normalize('NFD')
              .replace(/[̀-ͯ]/g, '')
              .toLowerCase()}.png`,
          });
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
  });
}

test('estribo preserva os valores e o rodapé com campos condicionais ao trocar de aba', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openArmatures(page);
  const dialog = await openDialog(page, 'Critérios do estribo');
  const first = await layout(dialog);
  await dialog.getByLabel('Bitola do estribo (mm)').fill('10');
  await dialog
    .getByRole('combobox', { name: 'Referência das medidas' })
    .selectOption('concrete');
  await expect(
    dialog.getByLabel('Cobrimento até face do aço (mm)'),
  ).toBeVisible();
  await tab(dialog, 'Distribuição').click();
  await tab(dialog, 'Representação').click();
  await tab(dialog, 'Forma').click();
  await expect(dialog.getByLabel('Bitola do estribo (mm)')).toHaveValue('10');
  await expect(
    dialog.getByRole('combobox', { name: 'Referência das medidas' }),
  ).toHaveValue('concrete');
  const after = await layout(dialog);
  expect(after.box).toEqual(first.box);
  expect(after.footer).toEqual(first.footer);
  expect(after.bodyScrollsY).toBe(false);

  // Grampo de pilar: conteúdo condicional maior continua acessível.
  await dialog
    .getByRole('combobox', { name: 'Formato do estribo' })
    .selectOption('clamp-s');
  const clamp = await layout(dialog);
  expect(clamp.box).toEqual(first.box);
  expect(clamp.footer).toEqual(first.footer);
  expect(clamp.dialogScrolls).toBe(false);
  const last = dialog.getByLabel('Folga física de envolvimento (mm)');
  await last.focus();
  await expect(last).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('em janela pequena ou com zoom, só o corpo rola e abas, foco, erros e ações seguem acessíveis', async ({
  page,
}) => {
  // 1280×720 com zoom de 150% equivale a cerca de 853×480 px CSS.
  await page.setViewportSize({ width: 853, height: 480 });
  await openArmatures(page);
  const dialog = await openDialog(page, 'Critérios do estribo');
  const state = await layout(dialog);
  expect(state.bodyScrollsY).toBe(true);
  expect(state.dialogScrolls).toBe(false);
  expect(state.pageScrollsX).toBe(false);
  expect(state.box[1]).toBeGreaterThanOrEqual(0);
  expect(state.box[1] + state.box[3]).toBeLessThanOrEqual(480);
  const footer = dialog.locator('.dialog-actions');
  await expect(footer).toBeInViewport({ ratio: 1 });
  await expect(dialog.locator('.stirrup-tabs')).toBeInViewport({ ratio: 1 });

  // Teclado: o campo focado entra na área visível do corpo.
  const hook = dialog.getByLabel('Trecho reto do gancho 2');
  for (let i = 0; i < 40; i++) {
    if (await hook.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(hook).toBeFocused();
  await expect(hook).toBeInViewport();
  const inside = await hook.evaluate((el) => {
    const body = el.closest('.stirrup-dialog-body')!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= body.top - 1 && r.bottom <= body.bottom + 1;
  });
  expect(inside).toBe(true);
  await expect(footer).toBeInViewport({ ratio: 1 });

  // Erro de validação: a mensagem aparece sem deslocar caixa nem rodapé.
  const bitola = dialog.getByLabel('Bitola do estribo (mm)');
  await bitola.fill('');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('alert')).toBeInViewport();
  const withError = await layout(dialog);
  expect(withError.box).toEqual(state.box);
  expect(withError.footer).toEqual(state.footer);
  await expect(
    dialog.getByRole('button', { name: 'Usar critérios e lançar' }),
  ).toBeDisabled();
  await expect(
    dialog.getByRole('button', { name: 'Cancelar' }),
  ).toBeInViewport();
  if (captureDir)
    await page.screenshot({
      path: `${captureDir}/estribo-853x480-zoom150-erro.png`,
    });
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toBeHidden();
});
