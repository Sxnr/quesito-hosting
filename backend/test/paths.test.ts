import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isInside, safeResolve } from '../src/utils/safePath'
import { resolveIn } from '../src/utils/fileManager'

test('safeResolve no deja salir de la carpeta', () => {
  assert.equal(safeResolve('/srv/a', 'b/c'), '/srv/a/b/c')
  assert.throws(() => safeResolve('/srv/a', '../b'))
  assert.throws(() => safeResolve('/srv/a', '/etc/passwd'))
  assert.ok(!isInside('/srv/a', '/srv/ab'))
  assert.ok(isInside('/srv/a', '/srv/a'))
})

test('resolveIn rechaza ../, la carpeta interna y enlaces hacia fuera', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qh-'))
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'qh-out-'))
  try {
    fs.mkdirSync(path.join(root, 'world'))
    fs.symlinkSync(outside, path.join(root, 'escape'))
    assert.equal(resolveIn(root, 'world/level.dat'), path.join(fs.realpathSync(root), 'world/level.dat'))
    assert.equal(resolveIn(root, '/world'), path.join(fs.realpathSync(root), 'world'))
    assert.throws(() => resolveIn(root, '../x'))
    assert.throws(() => resolveIn(root, 'world/../../x'))
    assert.throws(() => resolveIn(root, 'escape/secreto.txt'))
    assert.throws(() => resolveIn(root, 'escape'))
    assert.throws(() => resolveIn(root, 'a\0b'))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(outside, { recursive: true, force: true })
  }
})
