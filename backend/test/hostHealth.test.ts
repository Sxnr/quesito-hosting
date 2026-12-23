// Salud del equipo: lectura de SMART y de la lista de actualizaciones
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSmart, parseUpdates } from '../src/services/hostHealth'

test('disco SATA sano', () => {
  const d = parseSmart('/dev/sda', {
    model_name: 'Samsung SSD 870', serial_number: 'S6PXNG0R123456', user_capacity: { bytes: 500107862016 }, rotation_rate: 0,
    smart_status: { passed: true }, temperature: { current: 31 }, power_on_time: { hours: 9000 },
    ata_smart_attributes: { table: [{ id: 5, raw: { value: 0 } }, { id: 197, raw: { value: 0 } }] },
  })
  assert.equal(d.verdict, 'ok'); assert.equal(d.type, 'SSD'); assert.equal(d.sizeGb, 500); assert.equal(d.serialTail, '3456')
  assert.deepEqual(d.reasons, ['Todo bien.'])
})

test('disco con sectores pendientes = malo; reasignados = vigilar', () => {
  const bad = parseSmart('/dev/sdb', { rotation_rate: 7200, smart_status: { passed: true }, ata_smart_attributes: { table: [{ id: 197, raw: { value: 8 } }] } })
  assert.equal(bad.verdict, 'bad'); assert.equal(bad.type, 'HDD')
  const warn = parseSmart('/dev/sdb', { smart_status: { passed: true }, ata_smart_attributes: { table: [{ id: 5, raw: { value: 3 } }] } })
  assert.equal(warn.verdict, 'warn')
  const failing = parseSmart('/dev/sdc', { smart_status: { passed: false } })
  assert.equal(failing.verdict, 'bad')
})

test('NVMe gastado', () => {
  const d = parseSmart('/dev/nvme0', { device: { protocol: 'NVMe' }, smart_status: { passed: true }, nvme_smart_health_information_log: { percentage_used: 93, media_errors: 0, available_spare: 100 } })
  assert.equal(d.type, 'NVMe'); assert.equal(d.verdict, 'bad'); assert.match(d.reasons[0], /93%/)
})

test('disco virtual sin SMART', () => {
  const d = parseSmart('/dev/vda', { smartctl: { messages: [{ string: 'Unable to detect device type', severity: 'error' }] } })
  assert.equal(d.verdict, 'unknown'); assert.equal(d.error, 'Unable to detect device type')
})

test('lista de actualizaciones', () => {
  const p = parseUpdates('nginx|1.22.1-9|1.22.1-9+deb12u1\nbash|5.2.15|5.2.21\n\nbasura sin barra\n$(id)|1|2\n')
  assert.deepEqual(p.map((x) => x.name), ['nginx', 'bash'])
  assert.equal(p[0].next, '1.22.1-9+deb12u1')
})
