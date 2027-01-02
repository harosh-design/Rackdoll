import { hairColors, kitColors, markings, models, NAME_LIMIT, patterns, skinTones, tattoos } from '../characters';
import { emblems } from '../render/characterArt';

const paths = {
  close: 'M5 5L19 19M19 5L5 19',
  undo: 'M10 5L4 11L10 17M4 11H14Q21 11 21 19',
  redo: 'M14 5L20 11L14 17M20 11H10Q3 11 3 19',
  reset: 'M4 10A8.5 8.5 0 1 1 6 18M4 4V10H10',
  dice: 'M3 5Q3 3 5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19Z M7 7h.6M16.4 7h.6M11.7 12h.6M7 17h.6M16.4 17h.6',
  check: 'M4 12L9 17L20 6',
  plus: 'M5 12H19M12 5V19',
  picker: 'M14 5L19 10M16 7L19 4Q22 2 21 6L18 9M14 7L4 17L3 21L7 20L17 10',
  athlete: 'M4 21V19Q4 14 12 14T20 19V21M16 7A4 4 0 1 0 8 7A4 4 0 1 0 16 7Z',
  kit: 'M8 3Q12 10 16 3L22 6L20 12L17 11V21H7V11L4 12L2 6Z',
  details: 'M12 2L15 9L22 10L17 15L18 22L12 18L6 22L7 15L2 10L9 9Z',
  locker: 'M4 8H20V21H4ZM3 3H21V8H3ZM10 12H14',
};

export function icon(name: keyof typeof paths) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

function swatches(field: string, label: string, palette = kitColors) {
  return `<div class="ce-field" role="group" aria-label="${label}">
    <div class="ce-label">${label}</div>
    <div class="ce-colors">${palette.map((hex, i) =>
      `<button data-field="${field}" data-pick="${hex}" style="--swatch:${hex}" title="${label} ${i + 1} · ${hex}" aria-label="${label} ${i + 1}">${icon('check')}</button>`
    ).join('')}${field === 'skin' ? '' :
      `<label class="ce-custom" title="Custom ${label.toLowerCase()}">${icon('picker')}<input type="color" data-color="${field}" aria-label="Custom ${label.toLowerCase()}"></label>`}
    </div>
  </div>`;
}

function designs(field: string, label: string, values: readonly string[]) {
  return `<div class="ce-field" role="group" aria-label="${label}">
    <div class="ce-label">${label}</div>
    <div class="ce-options ce-designs">${values.map(value =>
      `<button data-field="${field}" data-pick="${value}">
        ${field === 'pattern' ? `<i class="ce-${value.toLowerCase()}"></i>` :
          `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" stroke="currentColor" d="${emblems[value as keyof typeof emblems]}"/></svg>`}
        ${value}
      </button>`).join('')}
    </div>
  </div>`;
}

export const editorTemplate = `
  <section class="ce-stage" aria-label="Character preview">
    <div class="ce-sun"></div>
    <div class="ce-figure">
      <canvas width="512" height="900" aria-label="Character portrait" id="ce-portrait"></canvas>
      <canvas width="840" height="1020" aria-label="On-court preview" id="ce-court" hidden></canvas>
    </div>
    <div class="ce-switch" role="group" aria-label="Edit player">
      <button data-side="1">Player 1</button><button data-side="2">Player 2</button>
    </div>
    <div class="ce-caption">
      <strong id="ce-nameplate"></strong>
      <div class="ce-views" role="group" aria-label="Preview">
        <button data-view="portrait">Portrait</button>
        <button data-view="face">Face</button>
        <button data-view="court">On court</button>
      </div>
    </div>
  </section>
  <div class="ce-panel">
    <header>
      <h2 id="editor-title">Character editor</h2>
      <button data-action="undo" aria-label="Undo" title="Undo">${icon('undo')}</button>
      <button data-action="redo" aria-label="Redo" title="Redo">${icon('redo')}</button>
      <button data-action="close" aria-label="Close without saving" title="Close without saving">${icon('close')}</button>
    </header>
    <nav aria-label="Character settings">${(['athlete', 'kit', 'details', 'locker'] as const).map(tab =>
      `<button data-tab="${tab}">${icon(tab)}${tab}</button>`).join('')}
    </nav>
    <div class="ce-scroll">
      <section data-section="athlete">
        <div class="ce-identity">
          <label class="ce-field"><span class="ce-label">Name</span>
            <input id="ce-name" type="text" autocomplete="off" spellcheck="false" maxlength="${NAME_LIMIT}">
          </label>
          <div class="ce-field" role="group" aria-label="Body">
            <div class="ce-label">Body</div>
            <div class="ce-options">${models.map(model =>
              `<button data-field="model" data-pick="${model}">${model === 'sol' ? 'Female' : 'Male'}</button>`).join('')}
            </div>
          </div>
        </div>
        <div class="ce-field" role="group" aria-label="Head style">
          <div class="ce-label">Head style</div>
          <div class="ce-options ce-heads">${[0, 1, 2].map(head =>
            `<button data-field="head" data-pick="${head}"><canvas aria-hidden="true" width="160" height="160"></canvas><span></span></button>`
          ).join('')}</div>
        </div>
        ${swatches('skin', 'Skin tone', skinTones)}
        ${swatches('hair', 'Hair color', hairColors)}
      </section>
      <section data-section="kit" hidden>
        ${designs('pattern', 'Fabric pattern', patterns)}
        ${swatches('kit', 'Main color')}
        ${swatches('trim', 'Trim & print')}
        ${swatches('wrists', 'Wristbands')}
      </section>
      <section data-section="details" hidden>
        ${swatches('headwear', 'Headwear')}
        ${designs('paint', 'Face paint', markings)}
        ${swatches('paintColor', 'Paint color')}
        ${designs('tattoo', 'Arm tattoo', tattoos)}
      </section>
      <section data-section="locker" hidden>
        <div class="ce-label">Saved characters</div>
        <div class="ce-slots">${[0, 1, 2, 3].map(i =>
          `<div class="ce-slot">
            <button data-slot="${i}">${icon('plus')}<canvas width="128" height="128" aria-hidden="true"></canvas><span></span></button>
            <button data-remove="${i}" title="Clear slot" aria-label="Clear slot ${i + 1}">${icon('close')}</button>
          </div>`
        ).join('')}</div>
        <p>Save the current character in an empty slot. Pick a saved character to use it on either side.</p>
      </section>
    </div>
    <footer>
      <button data-action="random">${icon('dice')}Randomize</button>
      <button data-action="reset" title="Restore player defaults" aria-label="Restore player defaults">${icon('reset')}</button>
      <button data-action="cancel">Cancel</button>
      <button data-action="save">${icon('check')}Save changes</button>
    </footer>
  </div>`;
