import { FFA_MAX_PLAYERS } from '../shared/constants.js';
import type { BotSettings, RoomStatePayload } from '../shared/types.js';

const levels = ['easy', 'normal', 'hard'] as const;

export function botControls(room: RoomStatePayload, owner: boolean, solo: boolean): string {
  const settings = room.bots;
  if (!settings || room.phase !== 'lobby') return '';
  const count = room.players.filter(p => p.bot).length;
  if (!owner) return settings.count ? `<span class="field-label">Bots · ${count} · ${settings.difficulty}</span>` : '';
  const available = FFA_MAX_PLAYERS - (room.players.length - count);
  const fill = settings.count === 'fill';
  return `
    <div class="bot-options">
      <div class="bot-line">
        <span class="field-label">Bots · ${count}</span>
        ${solo ? '' : `<button type="button" class="chip ${fill ? 'active' : ''}" id="btn-fill-bots" aria-pressed="${fill}">Fill slots</button>`}
        ${room.mode === 'ffa' ? `
          <button type="button" class="chip" data-bot-count="${count - 1}" aria-label="Remove bot" ${count <= (solo ? 1 : 0) ? 'disabled' : ''}>−</button>
          <button type="button" class="chip" data-bot-count="${count + 1}" aria-label="Add bot" ${count >= available ? 'disabled' : ''}>+</button>`
          : solo ? '<span class="bot-hint">Set by team size</span>' : ''}
      </div>
      ${settings.count ? `
        <div class="bot-levels" role="group" aria-label="Bot difficulty">
          ${levels.map(level => `<button type="button" class="chip ${settings.difficulty === level ? 'active' : ''}"
            data-bot-level="${level}" aria-pressed="${settings.difficulty === level}">${level}</button>`).join('')}
        </div>` : ''}
    </div>`;
}

export function bindBotControls(el: HTMLElement, settings: BotSettings, change: (next: BotSettings) => void): void {
  el.querySelector('#btn-fill-bots')?.addEventListener('click', () =>
    change({ ...settings, count: settings.count === 'fill' ? 0 : 'fill' }));
  el.querySelectorAll<HTMLButtonElement>('[data-bot-count]').forEach(button =>
    button.addEventListener('click', () => change({ ...settings, count: Number(button.dataset.botCount) })));
  for (const difficulty of levels) {
    el.querySelector(`[data-bot-level="${difficulty}"]`)?.addEventListener('click', () => change({ ...settings, difficulty }));
  }
}
