import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseListeningPorts, pickFreePort } from '../src/utils/ports'

// Extracto real de /proc/net/tcp: 25565 (0x63DD) y 22 (0x0016) en LISTEN,
// 25566 (0x63DE) con una conexión establecida (01) que no cuenta.
const PROC = `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000:63DD 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1 1 0000000000000000 100 0 0 10 0
   1: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 2 1 0000000000000000 100 0 0 10 0
   2: 3201A8C0:63DE 0B01A8C0:D2F0 01 00000000:00000000 02:000A0F2A 00000000  1000        0 3 2 0000000000000000 20 4 30 10 -1
`
const PROC6 = `  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000000000000000000000000000:1E61 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 4 1 0000000000000000 100 0 0 10 0
`

test('puertos en escucha: solo LISTEN, en IPv4 e IPv6', () => {
  assert.deepEqual([...parseListeningPorts(PROC)].sort((a, b) => a - b), [22, 25565])
  assert.deepEqual([...parseListeningPorts(PROC6)], [7777])
  assert.equal(parseListeningPorts('').size, 0)
  assert.equal(parseListeningPorts('cabecera\nbasura sin columnas\n').size, 0)
})

test('asignación de puertos: salta los del panel y los de otros programas', () => {
  const listening = parseListeningPorts(PROC) // 25565 ocupado por otro programa
  assert.equal(pickFreePort(25565, 36, new Set(), listening), 25566)
  assert.equal(pickFreePort(25565, 36, new Set([25566, 25567]), listening), 25568)
  // Sin nada ocupado devuelve el primero del rango
  assert.equal(pickFreePort(25565, 36), 25565)
})

test('asignación de puertos: rango lleno o vacío devuelve null', () => {
  const all = Array.from({ length: 36 }, (_, i) => 25565 + i)
  assert.equal(pickFreePort(25565, 36, all), null)
  assert.equal(pickFreePort(25565, 36, all.slice(0, 35)), 25600)
  assert.equal(pickFreePort(7777, 0), null)
})
