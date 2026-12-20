import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UPCOMING_GAMES, UPCOMING_IDS } from '../src/games/upcoming'

test('catálogo de juegos que vienen: ids únicos y datos completos', () => {
  assert.equal(UPCOMING_IDS.size, UPCOMING_GAMES.length)
  for (const g of UPCOMING_GAMES) {
    assert.match(g.id, /^[a-z0-9-]+$/)
    assert.match(g.color, /^#[0-9a-f]{6}$/i)
    assert.ok(g.features.length > 0, g.id)
    assert.ok(g.ramGb > 0, g.id)
    assert.ok(['planned', 'idea'].includes(g.stage), g.id)
  }
})
