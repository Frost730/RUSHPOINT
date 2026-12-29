import type { LobbyPlayerInfo, TeamId } from '../shared/types.js';

type Player = Pick<LobbyPlayerInfo, 'team' | 'connected'>;

// Keep earlier joiners in place when several moves would work equally well.
function closeGap(roster: Player[], connected: boolean): boolean {
  const gap = roster.reduce((sum, player) => sum + (player.team === 0 ? 1 : -1), 0);
  const larger = gap > 0 ? 0 : 1;
  let moves = Math.floor(Math.abs(gap) / 2);
  if (!moves) return false;
  for (let i = roster.length - 1; i >= 0 && moves; i--) {
    const player = roster[i];
    if (player.connected === connected && player.team === larger) {
      player.team = larger === 0 ? 1 : 0;
      moves--;
    }
  }
  return true;
}

function shuffleTeams(players: Player[]): void {
  // At most eight players, so we can sample the valid splits uniformly
  // without retrying a random shuffle that produced the same teammates.
  const choices: TeamId[][] = [];
  for (let mask = 0; mask < 2 ** players.length; mask++) {
    const teams = players.map((_, i): TeamId => (mask & (1 << i)) ? 1 : 0);
    const amber = teams.filter(team => team === 1).length;
    if (Math.abs(2 * amber - players.length) > 1) continue;
    if (players.every((p, i) => p.team === teams[i])) continue;
    // A color swap alone is only useful in a duel.
    if (players.length > 2 && players.every((p, i) => p.team !== teams[i])) continue;
    choices.push(teams);
  }
  const split = choices[Math.floor(Math.random() * choices.length)];
  players.forEach((p, i) => { p.team = split[i]; });
}

/** Called in join order. Keep both the live teams and the full roster within one player. */
export function arrangeLobbyTeams(roster: Player[], action: 'auto_balance' | 'shuffle_teams'): boolean {
  const online = roster.filter(p => p.connected);
  let changed: boolean;
  if (action === 'shuffle_teams') {
    if (online.length < 2) return false;
    shuffleTeams(online);
    changed = true;
  } else {
    changed = closeGap(online, true);
  }

  // With the live teams balanced, any remaining excess can be moved
  // entirely among reserved slots. Reconnecting players still have a seat.
  const reservationsMoved = closeGap(roster, false);
  return changed || reservationsMoved;
}
