import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { switches } from './index.js'

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-switch-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const svc = switches(home)
  const skills = {}
  function add(id, source) {
    const dir = path.join(home, '.agents/skills', id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'SKILL.md'), id)
    skills[id] = { source }
    fs.writeFileSync(svc.lock, JSON.stringify({ skills }))
  }
  add('tdd', 'mattpocock/skills')
  add('other', 'other/skills')
  return { svc, home, add }
}

test('off persists, includes new installs, and on never overrides personal rules', async t => {
  const { svc, home, add } = fixture(t)
  let reloads = 0
  const reload = async () => { reloads++ }
  assert.deepEqual(svc.denied(), [])
  await svc.run('off mattpocock/skills', reload)
  await svc.run('off mattpocock/skills', reload)
  add('research', 'mattpocock/skills')
  assert.match(await svc.run('list'), /OFF mattpocock\/skills \(2\)/)
  const personal = { action: 'skill', resource: 'research', effect: 'deny' }
  function permissions() {
    const agent = { id: 'build', permissions: [personal] }
    switches(home).filter({ list: () => [agent], update: (_, fn) => fn(agent) })
    return agent.permissions
  }
  assert.deepEqual(permissions().map(r => r.resource), ['research', 'tdd', 'research'])
  await svc.run('on mattpocock/skills', reload)
  assert.deepEqual(permissions(), [personal])
  assert.equal(reloads, 3)
})

test('unknown sources and malformed commands have no side effects', async t => {
  const { svc } = fixture(t)
  for (const text of ['on', 'off ../x', 'off fake/skills', 'off other/skills extra', 'remove other/skills']) {
    await svc.run(text, () => assert.fail())
  }
  assert.equal(fs.existsSync(svc.state), false)
})

test('independent switches and explicit refresh failure', async t => {
  const { svc } = fixture(t)
  await svc.run('off other/skills')
  assert.match(await svc.run('off mattpocock/skills', async () => { throw Error() }), /刷新失败/)
  await svc.run('on other/skills')
  assert.deepEqual(svc.denied(), [{ action: 'skill', resource: 'tdd', effect: 'deny' }])
})

test('menu reflects the catalog and respects concurrent changes', async t => {
  const { svc, add } = fixture(t)
  add('research', 'mattpocock/skills')
  const field = svc.menu()
  assert.equal(field.options[0].label, 'mattpocock/skills · 2 项')
  assert.deepEqual(field.default, ['mattpocock/skills', 'other/skills'])
  await svc.run('off other/skills')
  add('new', 'new/skills')
  let reloads = 0
  const reload = async () => { reloads++ }
  await svc.apply(field, ['other/skills'], reload)
  assert.deepEqual(svc.menu().default, ['new/skills'])
  assert.equal(reloads, 1)
  await svc.apply(svc.menu(), [], reload)
  assert.deepEqual(svc.menu().default, [])
  await svc.apply(svc.menu(), ['mattpocock/skills', 'other/skills', 'new/skills'], reload)
  assert.deepEqual(svc.denied(), [])
  assert.equal(reloads, 3)
})

test('unchanged or invalid form replies do not write to disk', async t => {
  const { svc } = fixture(t)
  const field = svc.menu()
  await svc.apply(field, field.default, assert.fail)
  await assert.rejects(svc.apply(field, ['invalid/repo'], assert.fail))
  assert.equal(fs.existsSync(svc.state), false)
})

test('explain includes disabled sources, limits metadata and never changes switches', async t => {
  const { svc, home, add } = fixture(t)
  add('research', 'mattpocock/skills')
  await svc.run('off mattpocock/skills')
  const rows = svc.explain([
    { id: 'tdd', path: path.join(home, '.agents/skills/tdd/SKILL.md'),
      description: 'Test\n driven ' + 'x'.repeat(200), content: 'private body' },
    { id: 'other', path: '/project/skills/other/SKILL.md', description: 'project override' },
  ])
  assert.equal(rows.length, 2)
  assert.equal(rows[0].status, 'OFF')
  assert.equal(rows[0].count, 2)
  assert.equal(rows[0].skills[0].description.length, 180)
  assert.match(rows[0].skills[0].description, /^Test driven /)
  assert.equal(rows[1].status, 'ON')
  assert.doesNotMatch(JSON.stringify(rows), /private body|project override|SKILL.md/)
  assert.deepEqual(svc.menu().default, ['other/skills'])
})

test('project menu overrides only edited sources and preserves other projects', async t => {
  const { home, svc } = fixture(t)
  const a = switches(home, home)
  const b = switches(home, path.join(home, '.agents'))
  await svc.run('off mattpocock/skills')
  const field = a.menu()
  assert.deepEqual(field.default, ['other/skills'])
  await a.apply(field, ['mattpocock/skills', 'other/skills'], async () => {})
  await svc.run('off other/skills')
  assert.deepEqual(switches(home, home).menu().default, ['mattpocock/skills'])
  assert.deepEqual(a.denied().map(r => r.resource), ['other'])
  assert.deepEqual(b.menu().default, [])
  assert.deepEqual(svc.menu().default, [])
  assert.match(await a.run('list'), /ON mattpocock/)
  assert.equal(a.explain([])[0].status, 'ON')
  await a.run('reset')
  assert.deepEqual(a.menu().default, [])
  assert.equal(fs.existsSync(a.projectFile), false)
})

test('returning to the global value restores inheritance', async t => {
  const { home, svc } = fixture(t)
  const a = switches(home, home)
  await a.run('off other/skills')
  assert.deepEqual(a.menu().default, ['mattpocock/skills'])
  await a.run('on other/skills')
  assert.equal(fs.existsSync(a.projectFile), false)
  await svc.run('off other/skills')
  assert.deepEqual(a.menu().default, svc.menu().default)
})

test('overrides travel with the project, with no user-level project state', async t => {
  const { home, svc } = fixture(t)
  const root = fs.mkdtempSync(path.join(home, 'repo-'))
  const a = switches(home, root)
  assert.deepEqual(a.menu().default, svc.menu().default)
  assert.deepEqual(fs.readdirSync(root), [])
  await a.run('off other/skills')
  assert.equal(a.projectFile, path.join(root, 'opencode.jsonc'))
  assert.match(fs.readFileSync(a.projectFile, 'utf8'), /"action":"skill","resource":"other","effect":"deny"/)
  assert.equal(fs.existsSync(svc.state), false)
  fs.renameSync(root, root + '-moved')
  const moved = switches(home, root + '-moved')
  assert.deepEqual(moved.menu().default, ['mattpocock/skills'])
  const sibling = path.join(path.dirname(moved.projectFile), 'keep.txt')
  fs.writeFileSync(sibling, 'keep')
  await moved.run('reset')
  assert.deepEqual(fs.readdirSync(path.dirname(sibling)), ['keep.txt'])
})

test('invalid project JSON preserves global rules and cannot be overwritten silently', async t => {
  const { home, svc } = fixture(t)
  await svc.run('off other/skills')
  const a = switches(home, home)
  fs.writeFileSync(a.projectFile, '{"permissions": invalid}')
  assert.deepEqual(a.denied(), svc.denied())
  await assert.rejects(a.run('on other/skills'))
  assert.equal(fs.readFileSync(a.projectFile, 'utf8'), '{"permissions": invalid}')
})

test('reset and writes do not follow a linked project config', async t => {
  const { home } = fixture(t)
  const a = switches(home, home)
  fs.symlinkSync(path.join(home, '.agents/.skill-lock.json'), a.projectFile)
  await assert.rejects(a.run('reset'))
  await assert.rejects(a.run('off other/skills'))
})

test('native JSONC preserves comments, manual rules and unrelated config on reset', async t => {
  const { home, svc } = fixture(t)
  const a = switches(home, home)
  const manual = '{"action":"skill","resource":"tdd","effect":"deny"}'
  fs.writeFileSync(a.projectFile, `{ // keep
    "model":"example/mock",
    "permissions":[${manual},], // manual
  }`)
  await svc.run('off mattpocock/skills')
  await a.run('on mattpocock/skills')
  await a.run('off other/skills')
  assert.match(fs.readFileSync(a.projectFile, 'utf8'), /"effect":"allow"/)
  await a.run('reset')
  const text = fs.readFileSync(a.projectFile, 'utf8')
  for (const item of ['// keep', '// manual', manual, 'example/mock']) assert.ok(text.includes(item))
  assert.doesNotMatch(text, /skill-switch:/)
})

test('create permissions in existing config without touching opencode.json', async t => {
  const { home } = fixture(t)
  const a = switches(home, home)
  const sibling = path.join(home, 'opencode.json')
  fs.writeFileSync(sibling, '{}')
  fs.writeFileSync(a.projectFile, '{ "model": "example/mock" }')
  await a.run('off other/skills')
  assert.deepEqual(a.menu().default, ['mattpocock/skills'])
  await a.run('reset')
  assert.match(fs.readFileSync(a.projectFile, 'utf8'), /example\/mock/)
  assert.equal(fs.readFileSync(sibling, 'utf8'), '{}')
})
