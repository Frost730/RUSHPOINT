import assert from 'node:assert/strict';
import test from 'node:test';
import type { TeamId } from '../../src/shared/types.js';
import { arrangeLobbyTeams } from '../../src/server/lobbyTeams.js';

function roster(cyan: number, amber: number, heldCyan = 0, heldAmber = 0) {
  const group = (n: number, team: TeamId, connected: boolean) =>
    Array.from({ length: n }, () => ({ team, connected }));
  return [...group(cyan, 0, true), ...group(amber, 1, true), ...group(heldCyan, 0, false), ...group(heldAmber, 1, false)];
}

function gap(players: { team: TeamId }[]) {
  return Math.abs(players.reduce((n, p) => n + (p.team === 0 ? 1 : -1), 0));
}

test('auto-balance moves the fewest live players and leaves room for every reconnect', () => {
  for (let cyan = 0; cyan <= 4; cyan++) {
    for (let amber = 0; amber <= 4; amber++) {
      for (let heldCyan = 0; heldCyan <= 4 - cyan; heldCyan++) {
        for (let heldAmber = 0; heldAmber <= 4 - amber; heldAmber++) {
          const players = roster(cyan, amber, heldCyan, heldAmber);
          const original = players.map(p => p.team);
          const changed = arrangeLobbyTeams(players, 'auto_balance');
          const online = players.filter(p => p.connected);
          assert.equal(online.filter((p, i) => p.team !== original[i]).length, Math.floor(Math.abs(cyan - amber) / 2));
          assert.equal(changed, players.some((p, i) => p.team !== original[i]));
          assert.ok(gap(online) <= 1 && gap(players) <= 1);
          assert.equal(arrangeLobbyTeams(players, 'auto_balance'), false);
        }
      }
    }
  }
});

test('shuffle changes actual teammates, balances odd counts and keeps reserved seats', () => {
  for (let cyan = 0; cyan <= 4; cyan++) {
    for (let amber = 0; amber <= 4; amber++) {
      const players = roster(cyan, amber, 4 - cyan, 4 - amber);
      const online = players.filter(p => p.connected);
      for (let i = 0; i < 10; i++) {
        const before = players.map(p => p.team);
        const changed = arrangeLobbyTeams(players, 'shuffle_teams');
        assert.equal(changed, online.length >= 2);
        if (!changed) {
          assert.deepEqual(players.map(p => p.team), before);
          continue;
        }
        const moved = online.filter((p, j) => p.team !== before[j]).length;
        assert.ok(moved > 0);
        if (online.length > 2) assert.ok(moved < online.length, 'only swapped colors');
        assert.ok(gap(online) <= 1);
        assert.equal(gap(players), 0);
      }
    }
  }
});
