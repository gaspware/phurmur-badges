import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { language, start, texts } from './helpers.js'

let f, bo, moe
before(async () => {
  f = await start()
  bo = await f.member('bo')
  moe = await f.member('moe', 'Moderators')
})
after(() => f.close())
const soon = () => new Promise((resolve) => setTimeout(resolve, 150))
const idOf = async (name) => (await f.sql`SELECT id FROM ext_badges.badges WHERE name = ${name}`)[0].id

test('admins make badges, and members earn them by themselves', async () => {
  assert.equal((await moe.get('/x/badges/admin')).status, 404)
  assert.equal((await moe.post('/x/badges/admin/start')).status, 404)
  assert.equal((await bo.post('/x/badges/admin', { name: 'Mine', icon: 'M', colour: 'red' })).status, 404)
  assert.match((await f.admin.get('/admin')).text, /href="\/x\/badges\/admin"/)
  assert.equal((await f.admin.post('/x/badges/admin/start')).status, 303)

  const bad = await f.admin.post('/x/badges/admin', { name: 'Two', icon: 'abc', colour: 'red', description: '', rule: 'posts', amount: '2' })
  assert.equal(bad.status, 400)
  assert.match(bad.text, /icon must be/)
  await f.admin.post('/x/badges/admin', { name: 'Two <b>', icon: '2', colour: 'red', description: '', rule: 'posts', amount: '2' })

  const topic = (await bo.post('/s/general/new', { title: 'Hello', body: 'Text' })).location
  await soon()
  let page = (await bo.get(topic)).text
  assert.match(page, /badges-row[^]*First words/)
  assert.doesNotMatch(page, /Two &lt;b/)
  await bo.post(`/t/${topic.split('/')[2]}/reply`, { body: 'More' })
  await soon()
  page = (await f.visitor().get(topic)).text
  assert.match(page, /title="Two &lt;b&gt;"/)
  assert.match((await bo.get('/notifications')).text, /You got the badge “First words”/)
  assert.match((await bo.get('/u/bo')).text, /badges-pill[^]*First words/)
  assert.match((await bo.get('/x/badges/')).text, /For writing 2 posts/)
  assert.match((await bo.get(`/x/badges/${await idOf('First words')}`)).text, /href="\/u\/bo"/)
  assert.deepEqual(f.errors, [])
})

test('moderators give and take back badges by hand', async () => {
  const badge = await idOf('Good helper')
  assert.doesNotMatch((await bo.get('/u/bo')).text, /Give this badge/)
  assert.equal((await bo.post('/x/badges/give', { badge, username: 'bo' })).status, 404)
  assert.match((await moe.get('/u/bo')).text, /Give this badge/)
  assert.equal((await moe.post('/x/badges/give', { badge, username: 'bo' })).location, '/u/bo')
  await moe.post('/x/badges/give', { badge, username: 'bo' })
  assert.equal((await bo.get('/notifications')).text.match(/Good helper/g).length, 1)
  assert.equal((await bo.post(`/x/badges/${badge}/take`, { username: 'bo' })).status, 404)
  // One that was earned can't be taken.
  await moe.post(`/x/badges/${await idOf('First words')}/take`, { username: 'bo' })
  await moe.post(`/x/badges/${badge}/take`, { username: 'bo' })
  const page = (await f.visitor().get('/u/bo')).text
  assert.match(page, /First words/)
  assert.doesNotMatch(page, /Good helper/)
  assert.deepEqual(f.errors, [])
})

test('a changed or deleted badge, and odd addresses', async () => {
  const badge = await idOf('Talkative')
  await f.admin.post(`/x/badges/admin/${badge}`, { name: 'Chatty', icon: '💬', colour: 'blue', description: 'Talks', rule: 'posts', amount: '1' })
  assert.match((await bo.get('/u/bo')).text, /Chatty/)
  assert.equal((await f.admin.post(`/x/badges/admin/${badge}/delete`)).status, 400)
  await f.admin.post(`/x/badges/admin/${badge}/delete`, { sure: 'yes' })
  assert.doesNotMatch((await bo.get('/u/bo')).text, /Chatty/)
  for (const path of ['999', 'x', '0', 'admin/999']) assert.equal((await f.admin.get(`/x/badges/${path}`)).status, 404, path)
  assert.deepEqual(f.errors, [])
})

test('every text is in Norwegian', () => {
  assert.deepEqual(texts().filter((text) => !(text in language('nb'))), [])
})
