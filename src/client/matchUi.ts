import { getPlayerAccentColor } from '../shared/constants.js';
import { MAPS } from '../shared/maps/index.js';
import type { MatchResultPayload, RoomStatePayload, TeamId, WeaponId } from '../shared/types.js';
import { WEAPONS } from '../shared/weapons.js';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function clockText(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function modeLabel(room: Pick<RoomStatePayload, 'mode' | 'teamSize' | 'ffaRandomWeapons'>): string {
  return room.mode === 'ffa' ? (room.ffaRandomWeapons ? 'FFA · Random guns' : 'Free-for-all')
    : `${room.teamSize}v${room.teamSize}`;
}

export function matchGoal(room: RoomStatePayload): string {
  return room.phase === 'sudden_death' ? 'Sudden death' : `First to ${room.targetScore}`;
}

const teams = ['Cyan', 'Amber'];
const marks = ['▲', '◆'];

export function playerColor(room: RoomStatePayload | null, id: number, team: TeamId): string {
  if (room?.mode !== 'ffa') return team === 0 ? 'var(--cyan)' : 'var(--amber)';
  const info = room.players.find(p => p.id === id);
  return getPlayerAccentColor('ffa', team, info?.colorIndex ?? id);
}

function playerCell(name: string, self: boolean, color: string, marker: string): string {
  return `<td class="board-player" style="--accent:${color}">
    <div><b>${marker}</b><span>${escapeHtml(name)}</span>${self ? '<small>You</small>' : ''}</div>
  </td>`;
}

interface LiveStat {
  kills: number;
  deaths: number;
  primary: WeaponId;
  ping: number;
}

export function liveBoard(room: RoomStatePayload, self: number, stats: ReadonlyMap<number, LiveStat>,
                          scores: readonly number[], rtt: number): string {
  const ffa = room.mode === 'ffa';
  const rows = room.players.map(p => {
    const st = stats.get(p.id);
    return { ...p, kills: st?.kills ?? 0, deaths: st?.deaths ?? 0, primary: st?.primary ?? p.primary,
      ping: p.id === self && rtt > 0 ? rtt : st?.ping ?? p.ping };
  });
  rows.sort((a, b) => (ffa ? 0 : a.team - b.team) || b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);

  return `<div class="panel match-board">
    <header class="board-header">
      <div><span class="match-kicker">${modeLabel(room)} · ${matchGoal(room)}</span><h2>${MAPS[room.mapId].name}</h2></div>
      ${finalScore(ffa, scores)}
    </header>
    <table class="score-table" aria-label="Live scoreboard">
      <thead><tr><th>Player</th><th>Weapon</th><th class="num">Kills</th><th class="num">Deaths</th><th class="num">Ping</th></tr></thead>
      <tbody>${rows.map((p, idx) => {
        const mine = p.id === self;
        const marker = ffa ? `#${idx + 1}` : marks[p.team];
        const status = p.bot ? 'BOT' : p.connected ? `${p.ping} ms` : `Offline${p.reconnectLeftSec ? ' ' + p.reconnectLeftSec + 's' : ''}`;
        return `<tr data-player="${p.id}" class="${mine ? 'own-row' : ''}">
          ${playerCell(p.name, mine, playerColor(room, p.id, p.team), marker)}
          <td class="board-weapon">${WEAPONS[p.primary].shortName}</td>
          <td class="num">${p.kills}</td><td class="num">${p.deaths}</td>
          <td class="num ${p.connected ? '' : 'offline'}" data-score-ping="${p.id}">${status}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>
  </div>`;
}

function finalScore(ffa: boolean, scores: readonly number[]): string {
  return ffa
    ? `<div class="match-score"><small>Top score</small> ${scores[0]}</div>`
    : `<div class="match-score"><span class="team-c">▲ ${scores[0]}</span><i>–</i><span class="team-a">${scores[1]} ◆</span></div>`;
}

export function resultReason(res: MatchResultPayload): string {
  switch (res.reason) {
    case 'score': return 'Target eliminations reached';
    case 'time': return 'Highest score at full time';
    case 'sudden_death': return 'Sudden death winner';
    case 'draw': return 'Tied after sudden death';
    case 'forfeit': return res.forfeitCause === 'leave' ? 'Forfeit — a player left the match'
      : res.forfeitCause === 'timeout' ? 'Forfeit — reconnect time expired' : 'Forfeit';
  }
}

export function resultScreen(res: MatchResultPayload, room: RoomStatePayload | null, self: number): string {
  const owner = room?.ownerId === self;
  const ffa = res.mode === 'ffa';
  const player = res.rows.find(p => p.id === self);
  const winner = res.winner;
  const draw = winner === 'draw';
  // The host decides the winner. A forfeit can award victory to the trailing side.
  const won = ffa ? self === res.winnerPlayerId : player?.team === winner;
  const title = draw ? 'Draw' : !player ? 'Match over' : won ? 'VICTORY' : 'DEFEAT';
  const winnerName = res.winnerName ?? res.rows.find(p => p.id === res.winnerPlayerId)?.name;
  const winnerLabel = draw ? '' : ffa ? (winnerName ? `${escapeHtml(winnerName)} wins` : '')
    : `${marks[winner]} ${teams[winner]} wins`;
  const map = MAPS[res.mapId];
  const mode = modeLabel({ ...res, ffaRandomWeapons: room?.ffaRandomWeapons ?? false });
  return `<div class="screen result-screen">
    <section class="panel result-panel">
      <header class="result-header" style="--map-image:url('./map-previews/${map.id}.jpg')">
        <div class="result-outcome">
          <div class="match-kicker">${map.name} · ${mode} · ${clockText(res.durationSec)}</div>
          <div class="result-title"><h1 class="${draw || !player ? '' : won ? 'won' : 'lost'}">${title}</h1>
            <strong>${winnerLabel}</strong></div>
          <div class="result-reason">${resultReason(res)}</div>
        </div>
        ${finalScore(ffa, res.scores)}
      </header>
      <div class="result-stats">
        <table class="score-table" aria-label="Match results">
          <thead><tr><th>Player</th><th class="board-weapon">Weapon</th><th class="num">Kills</th>
            <th class="num">Deaths</th><th class="num" title="Headshots">HS</th>
            <th class="num" title="Damage">DMG</th><th class="num" title="Accuracy">ACC</th></tr></thead>
          <tbody>${res.rows.map((r, idx) => {
            const mine = r.id === self;
            return `<tr class="${mine ? 'own-row' : ''}">
              ${playerCell(r.name, mine, playerColor(room, r.id, r.team), ffa ? '#' + (idx + 1) : marks[r.team])}
              <td class="board-weapon">${WEAPONS[r.primary].shortName}</td>
              <td class="num">${r.kills}</td><td class="num">${r.deaths}</td><td class="num">${r.headshots}</td>
              <td class="num">${r.damage}</td><td class="num">${r.accuracy}%</td>
            </tr>`;
          }).join('')}</tbody>
        </table>
      </div>
      <footer class="result-actions">
        <button class="btn" id="btn-res-leave" type="button">Leave</button>
        ${owner ? '<button class="btn" id="btn-change-map" type="button">Change Map</button>' : ''}
        <button class="btn btn-primary" id="btn-rematch" type="button">${owner ? 'Rematch' : 'Vote Rematch'}</button>
      </footer>
    </section>
  </div>`;
}
