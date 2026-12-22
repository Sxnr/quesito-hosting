import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMysqlXml, isDangerous, cellText, humanSize, DB_NAME, MAX_ROWS } from '../src/services/dbConsole'

const XML = `<?xml version="1.0"?>

<resultset statement="SELECT id, nombre, nota FROM gatos WHERE id &lt; 3" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <row>
	<field name="id">1</field>
	<field name="nombre">Quesito &amp; Michi</field>
	<field name="nota" xsi:nil="true" />
  </row>
  <row>
	<field name="id">2</field>
	<field name="nombre"></field>
	<field name="nota">&lt;b&gt;hola&lt;/b&gt;</field>
  </row>
</resultset>
<resultset statement="select 1 from dual where 0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></resultset>
`

test('salida --xml de MariaDB/MySQL a tablas', () => {
  const sets = parseMysqlXml(XML)
  assert.equal(sets.length, 2)
  assert.equal(sets[0].command, 'SELECT')
  assert.deepEqual(sets[0].columns, ['id', 'nombre', 'nota'])
  assert.deepEqual(sets[0].rows, [['1', 'Quesito & Michi', null], ['2', '', '<b>hola</b>']])
  assert.equal(sets[0].rowCount, 2)
  assert.equal(sets[1].rows.length, 0)
  assert.deepEqual(parseMysqlXml(''), [])
})

test('muchas filas se recortan a MAX_ROWS', () => {
  const rows = Array.from({ length: MAX_ROWS + 5 }, (_, i) => `<row><field name="n">${i}</field></row>`).join('')
  const [s] = parseMysqlXml(`<resultset statement="select n">${rows}</resultset>`)
  assert.equal(s.rows.length, MAX_ROWS)
  assert.equal(s.truncated, true)
  assert.equal(s.rowCount, MAX_ROWS + 5)
})

test('consultas peligrosas piden confirmación', () => {
  for (const q of ['DROP TABLE gatos', 'truncate gatos', 'DELETE FROM gatos', 'update gatos set n = 1',
    'select 1; delete from gatos;', 'DROP DATABASE x']) assert.ok(isDangerous(q), q)
  for (const q of ['SELECT * FROM gatos', "DELETE FROM gatos WHERE id = 3", 'UPDATE gatos SET n=1 WHERE id=2',
    "SELECT 'drop table x'", '-- drop table x\nSELECT 1', 'INSERT INTO gatos VALUES (1)']) assert.ok(!isDangerous(q), q)
})

test('celdas y tamaños legibles; nombres de base válidos', () => {
  assert.equal(cellText(null), null)
  assert.equal(cellText(5), '5')
  assert.equal(cellText({ a: 1 }), '{"a":1}')
  assert.equal(cellText(Buffer.from([1, 255])), '\\x01ff')
  assert.equal(humanSize(500), '500 B')
  assert.equal(humanSize(2048), '2.0 KB')
  assert.equal(humanSize(3 * 1024 * 1024), '3.0 MB')
  assert.ok(DB_NAME.test('tienda_1') && !DB_NAME.test('1abc') && !DB_NAME.test('a b') && !DB_NAME.test('x;drop'))
})
